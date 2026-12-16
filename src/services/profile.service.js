const { del } = require('@vercel/blob');
const pool = require('../config/db');
const HttpError = require('../utils/httpError');
const uploadService = require('./upload.service');
const { signFileUrl } = require('./files.service');

const PHOTO_TTL_SECONDS = 7 * 24 * 3600;

async function getProfile(userId, baseUrl) {
  const { rows } = await pool.query(
    `SELECT u.id AS user_id, u.name AS user_name, u.email, u.role, u.phone, u.photo_file_id,
            e.id AS emp_id, e.code, e.name AS emp_name, e.position, e.department,
            e.default_shift, e.annual_quota, e.quota_remaining,
            e.contract_end_date::text AS contract_end_date,
            (e.contract_end_date - (NOW() AT TIME ZONE 'Asia/Jakarta')::date) AS days_left,
            o.id AS office_id, o.name AS office_name,
            s1.id AS s1_id, s1.name AS s1_name,
            s2.id AS s2_id, s2.name AS s2_name,
            EXISTS (
              SELECT 1 FROM employees x
              WHERE x.is_active AND (x.supervisor_1_id = e.id OR x.supervisor_2_id = e.id)
            ) AS is_approver
     FROM users u
     LEFT JOIN employees e  ON e.id = u.employee_id
     LEFT JOIN offices   o  ON o.id = e.office_id
     LEFT JOIN employees s1 ON s1.id = e.supervisor_1_id
     LEFT JOIN employees s2 ON s2.id = e.supervisor_2_id
     WHERE u.id = $1`,
    [userId]
  );
  const r = rows[0];
  if (!r) throw new HttpError(404, 'NOT_FOUND', 'Pengguna tidak ditemukan');

  const roles = [r.role];
  if (r.is_approver) roles.push('approver');

  return {
    id: r.emp_id || r.user_id, // akun HR tanpa data karyawan memakai id akun
    code: r.code,
    name: r.emp_name || r.user_name,
    position: r.position,
    department: r.department,
    photo_url: r.photo_file_id && baseUrl ? signFileUrl(r.photo_file_id, baseUrl, PHOTO_TTL_SECONDS) : null,
    default_shift: r.default_shift,
    supervisor_1: r.s1_id ? { id: r.s1_id, name: r.s1_name } : null,
    supervisor_2: r.s2_id ? { id: r.s2_id, name: r.s2_name } : null,
    office: r.office_id ? { id: r.office_id, name: r.office_name } : null,
    contact: { email: r.email, phone: r.phone },
    contract: r.contract_end_date ? { end_date: r.contract_end_date, days_left: r.days_left } : null,
    leave_balance: r.emp_id
      ? { annual_quota: r.annual_quota, remaining: Number(r.quota_remaining), pending_days: 0 }
      : null,
    is_approver: Boolean(r.is_approver),
    roles,
  };
}

// Data pribadi sensitif sengaja tidak ikut pada GET /me, yang dipanggil di
// hampir setiap layar. Endpoint terpisah ini hanya dipanggil saat layar data
// pribadi dibuka, sehingga alamat dan rekening tidak ikut beredar ke mana-mana.
async function getPersonalData(userId) {
  const { rows } = await pool.query(
    `SELECT u.email, u.phone, e.address, e.bank_account, e.emergency_contact
     FROM users u LEFT JOIN employees e ON e.id = u.employee_id
     WHERE u.id = $1`,
    [userId]
  );
  const r = rows[0];
  if (!r) throw new HttpError(404, 'NOT_FOUND', 'Pengguna tidak ditemukan');

  return {
    contact: { email: r.email, phone: r.phone || null },
    address: r.address || null,
    bank_account: r.bank_account || null,
    emergency_contact: r.emergency_contact || null,
  };
}

async function updateProfile(userId, body = {}, baseUrl) {
  const phone = body.phone === undefined ? undefined : String(body.phone == null ? '' : body.phone).trim();
  const email = body.email === undefined ? undefined : String(body.email == null ? '' : body.email).trim().toLowerCase();

  if (phone !== undefined && phone.length > 30) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'Nomor telepon terlalu panjang', { phone: 'Terlalu panjang' });
  }
  if (email !== undefined) {
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      throw new HttpError(422, 'VALIDATION_ERROR', 'Format email tidak valid', { email: 'Tidak valid' });
    }
    const dup = await pool.query('SELECT 1 FROM users WHERE LOWER(email) = $1 AND id <> $2', [email, userId]);
    if (dup.rowCount) throw new HttpError(409, 'EMAIL_TAKEN', 'Email sudah dipakai akun lain');
  }

  await pool.query(
    `UPDATE users SET phone = COALESCE($2, phone), email = COALESCE($3, email), updated_at = NOW()
     WHERE id = $1`,
    [userId, phone === undefined ? null : phone, email === undefined ? null : email]
  );
  return getProfile(userId, baseUrl);
}

async function dropFile(fileId) {
  if (!fileId) return;
  const gone = await pool.query('DELETE FROM files WHERE id = $1 RETURNING storage_key', [fileId]);
  if (gone.rows[0]) {
    try { await del(gone.rows[0].storage_key, { access: 'private' }); }
    catch (err) { console.error('Gagal menghapus blob:', err.message); }
  }
}

async function setPhoto(userId, file, baseUrl) {
  if (!file) throw new HttpError(422, 'FILE_REQUIRED', 'File wajib diunggah');
  if (!String(file.mimetype).startsWith('image/')) {
    throw new HttpError(422, 'INVALID_FILE_TYPE', 'Foto profil harus berupa gambar JPG atau PNG');
  }
  const old = (await pool.query('SELECT photo_file_id FROM users WHERE id = $1', [userId])).rows[0];
  const uploaded = await uploadService.uploadFile(userId, file);
  await pool.query('UPDATE users SET photo_file_id = $2, updated_at = NOW() WHERE id = $1', [userId, uploaded.file_id]);
  await pool.query('UPDATE files SET used_at = NOW() WHERE id = $1', [uploaded.file_id]);
  await dropFile(old && old.photo_file_id);
  return getProfile(userId, baseUrl);
}

async function removePhoto(userId, baseUrl) {
  const old = (await pool.query('SELECT photo_file_id FROM users WHERE id = $1', [userId])).rows[0];
  await pool.query('UPDATE users SET photo_file_id = NULL, updated_at = NOW() WHERE id = $1', [userId]);
  await dropFile(old && old.photo_file_id);
  return getProfile(userId, baseUrl);
}

module.exports = { getProfile, getPersonalData, updateProfile, setPhoto, removePhoto };