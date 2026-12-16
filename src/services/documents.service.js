const jwt = require('jsonwebtoken');
const { Readable } = require('stream');
const { get, del } = require('@vercel/blob');
const pool = require('../config/db');
const { privateKey, publicKey } = require('../config/jwt');
const HttpError = require('../utils/httpError');
const { UUID_RE } = require('../utils/helpers');
const uploadService = require('./upload.service');
const { setHeaderBerkas } = require('../utils/fileType');
const notificationDispatcher = require('./notification.dispatcher');

const LINK_TTL_SECONDS = 300;
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const notFound = () => new HttpError(404, 'NOT_FOUND', 'Dokumen tidak ditemukan');
const bad = (message, fields) => new HttpError(422, 'VALIDATION_ERROR', message, fields);

const DOC_SELECT = `
  SELECT d.id, d.employee_id, d.kind, d.period, d.label, d.created_at, f.name, f.size, f.mime
  FROM employee_documents d JOIN files f ON f.id = d.file_id`;

const toDoc = (d) => ({
  id: d.id, kind: d.kind, period: d.period, label: d.label,
  name: d.name, size: Number(d.size), mime: d.mime, uploaded_at: d.created_at,
});

async function listMine(employeeId) {
  if (!employeeId) return [];
  const { rows } = await pool.query(`${DOC_SELECT} WHERE d.employee_id = $1 ORDER BY d.created_at DESC`, [employeeId]);
  return rows.map(toDoc);
}

// Slip gaji adalah employee_documents bertipe slip. Dibuatkan endpoint
// sendiri karena kontrak API memisahkannya dari dokumen lain, dan layar slip
// gaji hanya perlu baris bertipe ini.
async function listPayslips(employeeId, query = {}) {
  if (!employeeId) return [];

  const values = [employeeId];
  let where = "d.employee_id = $1 AND d.kind = 'slip'";

  if (query.year !== undefined && query.year !== '') {
    const year = String(query.year);
    if (!/^[0-9]{4}$/.test(year)) throw bad('year harus berupa 4 digit tahun', { year: 'Tidak valid' });
    values.push(year);
    where += ' AND LEFT(d.period, 4) = $' + values.length;
  }

  const { rows } = await pool.query(
    DOC_SELECT + ' WHERE ' + where + ' ORDER BY d.period DESC NULLS LAST, d.created_at DESC',
    values
  );
  return rows.map(toDoc);
}

async function addDocument(employeeId, actor, file, body = {}) {
  if (!UUID_RE.test(employeeId)) throw new HttpError(404, 'NOT_FOUND', 'Karyawan tidak ditemukan');

  const kind = body.kind;
  if (!['slip', 'kontrak'].includes(kind)) throw bad('kind harus slip atau kontrak', { kind: 'Tidak valid' });

  let period = null;
  let label = String(body.label || '').trim();
  if (kind === 'slip') {
    period = String(body.period || '');
    if (!PERIOD_RE.test(period)) throw bad('period harus berformat YYYY-MM', { period: 'Tidak valid' });
    if (!label) label = `Slip gaji ${period}`;
  } else if (!label) {
    throw bad('Nama dokumen wajib diisi', { label: 'Wajib diisi' });
  }

  const emp = await pool.query(
    `SELECT u.id AS user_id FROM employees e LEFT JOIN users u ON u.employee_id = e.id WHERE e.id = $1`,
    [employeeId]
  );
  if (!emp.rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Karyawan tidak ditemukan');

  if (kind === 'slip') {
    const dup = await pool.query(
      `SELECT 1 FROM employee_documents WHERE employee_id = $1 AND kind = 'slip' AND period = $2`,
      [employeeId, period]
    );
    if (dup.rowCount) throw new HttpError(409, 'DOCUMENT_EXISTS', 'Slip periode ini sudah ada. Hapus dulu untuk menggantinya.');
  }

  const uploaded = await uploadService.uploadFile(actor.id, file); // validasi tipe & simpan ke Blob
  const inserted = await pool.query(
    `INSERT INTO employee_documents (employee_id, kind, period, label, file_id, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [employeeId, kind, period, label, uploaded.file_id, actor.id]
  );
  await pool.query('UPDATE files SET used_at = NOW() WHERE id = $1', [uploaded.file_id]);

  if (emp.rows[0].user_id) {
    try {
      await notificationDispatcher.dispatchNotification({
        userId: emp.rows[0].user_id,
        event: 'document.uploaded',
        title: kind === 'slip' ? 'Slip gaji baru' : 'Dokumen kontrak baru',
        body: label,
        deepLink: 'hris://documents',
      });
    } catch (err) {
      console.error('Notifikasi document.uploaded gagal:', err.message);
    }
  }

  const { rows } = await pool.query(`${DOC_SELECT} WHERE d.id = $1`, [inserted.rows[0].id]);
  return toDoc(rows[0]);
}

async function deleteDocument(employeeId, docId) {
  if (!UUID_RE.test(employeeId) || !UUID_RE.test(docId)) throw notFound();
  const { rows } = await pool.query(
    `DELETE FROM employee_documents WHERE id = $1 AND employee_id = $2 RETURNING file_id`,
    [docId, employeeId]
  );
  if (!rows[0]) throw notFound();

  const file = await pool.query('DELETE FROM files WHERE id = $1 RETURNING storage_key', [rows[0].file_id]);
  if (file.rows[0]) {
    try { await del(file.rows[0].storage_key, { access: 'private' }); }
    catch (err) { console.error('Gagal menghapus blob:', err.message); }
  }
}

async function createLink(user, docId, baseUrl) {
  if (!UUID_RE.test(docId)) throw notFound();
  const { rows } = await pool.query(`${DOC_SELECT} WHERE d.id = $1`, [docId]);
  const doc = rows[0];
  const isHr = (user.roles || []).includes('hr');
  if (!doc || (!isHr && doc.employee_id !== user.employee_id)) throw notFound();

  const token = jwt.sign({ typ: 'file', doc: docId }, privateKey, {
    algorithm: 'RS256',
    expiresIn: LINK_TTL_SECONDS,
    subject: docId, // bukan id user, jadi token ini tidak bisa dipakai sebagai access token
  });
  return { url: `${baseUrl}/documents/${docId}/file?token=${encodeURIComponent(token)}`, expires_in: LINK_TTL_SECONDS };
}

async function openFile(docId, token, res) {
  let payload;
  try {
    payload = jwt.verify(String(token || ''), publicKey, { algorithms: ['RS256'] });
  } catch {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Tautan tidak valid atau sudah kedaluwarsa');
  }
  if (payload.typ !== 'file' || payload.doc !== docId) {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Tautan tidak valid');
  }

  const { rows } = await pool.query(
    `SELECT f.storage_key, f.name, f.mime FROM employee_documents d JOIN files f ON f.id = d.file_id WHERE d.id = $1`,
    [docId]
  );
  if (!rows[0]) throw notFound();

  const blob = await get(rows[0].storage_key, { access: 'private' });
  if (!blob || blob.statusCode !== 200) throw notFound();

  setHeaderBerkas(res, rows[0]);
  Readable.fromWeb(blob.stream).pipe(res);
}

module.exports = { toDoc, listMine, listPayslips, addDocument, deleteDocument, createLink, openFile };