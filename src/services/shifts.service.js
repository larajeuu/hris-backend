const crypto = require('crypto');
const pool = require('../config/db');
const HttpError = require('../utils/httpError');
const { UUID_RE, isTime } = require('../utils/helpers');

const bad = (message, fields) => new HttpError(422, 'VALIDATION_ERROR', message, fields);
const notFound = () => new HttpError(404, 'NOT_FOUND', 'Shift tidak ditemukan');

const COLS = `id, code, name, to_char(start_time, 'HH24:MI') AS start,
              to_char(end_time, 'HH24:MI') AS "end", color, late_tolerance_min`;

function normalize(body) {
  const name = String(body.name || '').trim();
  if (!name) throw bad('Nama shift wajib diisi', { name: 'Wajib diisi' });
  if (!isTime(body.start) || !isTime(body.end)) throw bad('Jam harus berformat HH:mm');
  if (body.end <= body.start) throw bad('Jam selesai harus setelah jam mulai');
  const color = body.color ? String(body.color) : null;
  if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) throw bad('Warna harus berformat #RRGGBB');
  return { name, start: body.start, end: body.end, color };
}

async function create(body) {
  const s = normalize(body);
  const tol = await pool.query(
    `SELECT COALESCE((value->>'late_tolerance_min')::int, 0) AS t FROM settings WHERE key = 'attendance'`
  );
  const slug = s.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 12) || 'shift';
  const code = `${slug}-${crypto.randomBytes(2).toString('hex')}`;

  try {
    const { rows } = await pool.query(
      `INSERT INTO shifts (name, code, start_time, end_time, color, late_tolerance_min)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLS}`,
      [s.name, code, s.start, s.end, s.color, tol.rows[0] ? tol.rows[0].t : 0]
    );
    return rows[0];
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'SHIFT_EXISTS', 'Nama shift sudah dipakai');
    throw err;
  }
}

async function update(id, body) {
  if (!UUID_RE.test(id)) throw notFound();
  const s = normalize(body);
  try {
    const { rows } = await pool.query(
      `UPDATE shifts SET name = $2, start_time = $3, end_time = $4, color = $5
       WHERE id = $1 RETURNING ${COLS}`,
      [id, s.name, s.start, s.end, s.color]
    );
    if (!rows[0]) throw notFound();
    return rows[0];
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'SHIFT_EXISTS', 'Nama shift sudah dipakai');
    throw err;
  }
}

async function remove(id) {
  if (!UUID_RE.test(id)) throw notFound();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const shift = (await client.query('SELECT id, code FROM shifts WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!shift) throw notFound();

    const weekly = (await client.query(`SELECT value FROM settings WHERE key = 'weekly_schedule'`)).rows[0];
    if (weekly && Array.isArray(weekly.value) && weekly.value.includes(id)) {
      throw new HttpError(409, 'SHIFT_IN_USE', 'Shift masih dipakai di pola mingguan. Pindahkan atau liburkan harinya dulu.');
    }

    await client.query('UPDATE employees SET default_shift = NULL WHERE default_shift = $1', [shift.code]);
    await client.query(
      `DELETE FROM work_schedules ws
       WHERE ws.shift_id = $1
         AND ws.work_date >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         AND NOT EXISTS (SELECT 1 FROM attendances a
                         WHERE a.employee_id = ws.employee_id AND a.work_date = ws.work_date)`,
      [id]
    );
    await client.query('DELETE FROM shifts WHERE id = $1', [id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23503') {
      throw new HttpError(409, 'SHIFT_HAS_HISTORY', 'Shift ini sudah tercatat di riwayat jadwal/absensi, jadi tidak bisa dihapus.');
    }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { create, update, remove };