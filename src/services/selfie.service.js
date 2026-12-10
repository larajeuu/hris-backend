const pool = require('../config/db');
const HttpError = require('../utils/httpError');
const { UUID_RE } = require('../utils/helpers');
const { signFileUrl } = require('./files.service');

// Dipanggil SEBELUM clock-in: wajib bila aturan "selfie_required" aktif
async function prepare(employeeId, body = {}) {
  const rules = (await pool.query(`SELECT value FROM settings WHERE key = 'attendance'`)).rows[0];
  const required = !!(rules && rules.value && rules.value.selfie_required);
  const id = body.selfie_file_id;

  if (!id) {
    if (required) throw new HttpError(422, 'SELFIE_REQUIRED', 'Foto selfie wajib dilampirkan');
    return null;
  }
  if (!UUID_RE.test(id)) throw new HttpError(422, 'INVALID_SELFIE', 'selfie_file_id tidak valid');

  const { rows } = await pool.query(
    `SELECT f.id FROM files f JOIN users u ON u.id = f.owner_user_id
     WHERE f.id = $1 AND u.employee_id = $2 AND f.used_at IS NULL
       AND f.expires_at > NOW() AND f.mime LIKE 'image/%'`,
    [id, employeeId]
  );
  if (!rows[0]) throw new HttpError(422, 'INVALID_SELFIE', 'Foto selfie tidak ditemukan atau sudah kedaluwarsa');
  return rows[0].id;
}

async function attach(attendanceId, fileId) {
  if (!fileId) return;
  await pool.query('UPDATE attendances SET selfie_file_id = $1 WHERE id = $2', [fileId, attendanceId]);
  await pool.query('UPDATE files SET used_at = NOW() WHERE id = $1', [fileId]);
}

async function urlFor(attendanceId, employeeId, baseUrl) {
  const { rows } = await pool.query(
    'SELECT selfie_file_id FROM attendances WHERE id = $1 AND employee_id = $2',
    [attendanceId, employeeId]
  );
  return rows[0] && rows[0].selfie_file_id ? signFileUrl(rows[0].selfie_file_id, baseUrl) : null;
}

module.exports = { prepare, attach, urlFor };