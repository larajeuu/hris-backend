const jwt = require('jsonwebtoken');
const { Readable } = require('stream');
const { get } = require('@vercel/blob');
const pool = require('../config/db');
const { privateKey, publicKey } = require('../config/jwt');
const HttpError = require('../utils/httpError');
const { UUID_RE } = require('../utils/helpers');

const notFound = () => new HttpError(404, 'NOT_FOUND', 'Berkas tidak ditemukan');

// Tautan bertanda tangan: aplikasi/Postman bisa membukanya tanpa header Authorization
function signFileUrl(fileId, baseUrl, ttlSeconds = 300) {
  const token = jwt.sign({ typ: 'filec', file: fileId }, privateKey, {
    algorithm: 'RS256', expiresIn: ttlSeconds, subject: fileId,
  });
  return `${baseUrl}/files/${fileId}/content?token=${encodeURIComponent(token)}`;
}

// Boleh dibuka oleh: pemilik unggahan, HR, atau pihak pada pengajuan yang melampirkan berkas itu
async function createLink(user, fileId, baseUrl) {
  if (!UUID_RE.test(fileId)) throw notFound();
  const { rows } = await pool.query(
    `SELECT f.owner_user_id,
            EXISTS (
              SELECT 1 FROM request_attachments ra JOIN requests r ON r.id = ra.request_id
              WHERE ra.file_id = f.id
                AND (r.employee_id = $2 OR EXISTS (
                  SELECT 1 FROM request_steps rs WHERE rs.request_id = r.id AND rs.approver_id = $2))
            ) AS via_request
     FROM files f WHERE f.id = $1`,
    [fileId, user.employee_id || null]
  );
  const f = rows[0];
  const isHr = (user.roles || []).includes('hr');
  if (!f || !(isHr || f.owner_user_id === user.id || f.via_request)) throw notFound();
  return { url: signFileUrl(fileId, baseUrl), expires_in: 300 };
}

async function streamFile(fileId, token, res) {
  let payload;
  try {
    payload = jwt.verify(String(token || ''), publicKey, { algorithms: ['RS256'] });
  } catch {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Tautan tidak valid atau sudah kedaluwarsa');
  }
  if (payload.typ !== 'filec' || payload.file !== fileId) {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Tautan tidak valid');
  }

  const { rows } = await pool.query('SELECT storage_key, name, mime FROM files WHERE id = $1', [fileId]);
  if (!rows[0]) throw notFound();

  const blob = await get(rows[0].storage_key, { access: 'private' });
  if (!blob || blob.statusCode !== 200) throw notFound();

  res.setHeader('Content-Type', rows[0].mime);
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(rows[0].name)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  Readable.fromWeb(blob.stream).pipe(res);
}

module.exports = { signFileUrl, createLink, streamFile };