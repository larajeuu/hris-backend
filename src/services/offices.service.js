const pool = require('../config/db');
const HttpError = require('../utils/httpError');
const { UUID_RE } = require('../utils/helpers');

const bad = (message, fields) => new HttpError(422, 'VALIDATION_ERROR', message, fields);
const notFound = () => new HttpError(404, 'NOT_FOUND', 'Kantor tidak ditemukan');
const COLS = 'id, name, latitude::float8 AS lat, longitude::float8 AS lng, radius_meters AS radius_m';

function normalize(b, cur = {}) {
  const name = b.name !== undefined ? String(b.name).trim() : cur.name;
  const lat = b.lat !== undefined ? Number(b.lat) : cur.lat;
  const lng = b.lng !== undefined ? Number(b.lng) : cur.lng;
  const radius = b.radius_m !== undefined ? Number(b.radius_m) : cur.radius_m;
  if (!name) throw bad('Nama kantor wajib diisi', { name: 'Wajib diisi' });
  if (!(lat >= -90 && lat <= 90) || !(lng >= -180 && lng <= 180)) throw bad('Koordinat tidak valid');
  if (!(radius >= 10 && radius <= 1000)) throw bad('Radius harus 10–1000 meter', { radius_m: 'Tidak valid' });
  return { name, lat, lng, radius };
}

async function list() {
  const { rows } = await pool.query(`SELECT ${COLS} FROM offices ORDER BY name`);
  return rows;
}

async function create(body = {}) {
  const o = normalize(body);
  const { rows } = await pool.query(
    `INSERT INTO offices (name, latitude, longitude, radius_meters) VALUES ($1, $2, $3, $4) RETURNING ${COLS}`,
    [o.name, o.lat, o.lng, o.radius]
  );
  return rows[0];
}

async function update(id, body = {}) {
  if (!UUID_RE.test(id)) throw notFound();
  const cur = (await pool.query(`SELECT ${COLS} FROM offices WHERE id = $1`, [id])).rows[0];
  if (!cur) throw notFound();
  const o = normalize(body, cur);
  const { rows } = await pool.query(
    `UPDATE offices SET name = $2, latitude = $3, longitude = $4, radius_meters = $5
     WHERE id = $1 RETURNING ${COLS}`,
    [id, o.name, o.lat, o.lng, o.radius]
  );
  return rows[0];
}

async function remove(id) {
  if (!UUID_RE.test(id)) throw notFound();
  try {
    const r = await pool.query('DELETE FROM offices WHERE id = $1', [id]);
    if (!r.rowCount) throw notFound();
  } catch (err) {
    if (err.code === '23503') {
      throw new HttpError(409, 'OFFICE_IN_USE', 'Kantor ini masih dipakai karyawan atau riwayat absensi');
    }
    throw err;
  }
}

module.exports = { list, create, update, remove };