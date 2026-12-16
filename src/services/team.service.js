const pool = require('../config/db');
const HttpError = require('../utils/httpError');
const REQUEST_TYPES = require('../config/requestTypes');
const { UUID_RE } = require('../utils/helpers');
const { SELECT_EMPLOYEES } = require('./employees.service');

// HR melihat semua karyawan aktif; atasan hanya bawahannya (Atasan 1 / Atasan 2)
function scope(user) {
  const roles = user.roles || [];
  if (roles.includes('hr')) return { where: 'e.is_active', values: [] };
  if (roles.includes('approver') && user.employee_id) {
    return { where: 'e.is_active AND (e.supervisor_1_id = $1 OR e.supervisor_2_id = $1)', values: [user.employee_id] };
  }
  throw new HttpError(403, 'FORBIDDEN', 'Anda tidak punya akses ke data tim');
}

async function list(user) {
  const { where, values } = scope(user);
  const { rows } = await pool.query(`${SELECT_EMPLOYEES} WHERE ${where} ORDER BY e.name`, values);
  return rows.map((e) => ({
    id: e.id, code: e.code, name: e.name, position: e.position, department: e.department,
    email: e.email, phone: e.phone, contract_end_date: e.contract_end_date,
    annual_quota: e.annual_quota, quota_remaining: e.quota_remaining,
    today_status: e.today_status, clock_in: e.clock_in, clock_out: e.clock_out,
  }));
}

async function detail(user, id) {
  if (!UUID_RE.test(id)) throw new HttpError(404, 'NOT_FOUND', 'Karyawan tidak ditemukan');
  const { where, values } = scope(user);

  const emp = await pool.query(
    `${SELECT_EMPLOYEES} WHERE ${where} AND e.id = $${values.length + 1}`,
    [...values, id]
  );
  const e = emp.rows[0];
  if (!e) throw new HttpError(404, 'NOT_FOUND', 'Karyawan tidak ditemukan');

  const [office, attendance, requests] = await Promise.all([
    pool.query(`SELECT o.name FROM employees x LEFT JOIN offices o ON o.id = x.office_id WHERE x.id = $1`, [id]),
    pool.query(
      `SELECT id, work_date::text AS date,
              to_char(clock_in AT TIME ZONE 'Asia/Jakarta', 'HH24:MI') AS clock_in,
              to_char(clock_out AT TIME ZONE 'Asia/Jakarta', 'HH24:MI') AS clock_out,
              status
       FROM attendances
       WHERE employee_id = $1 AND work_date >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date - 30
       ORDER BY work_date DESC`,
      [id]
    ),
    pool.query(
      `SELECT id, type, status, TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
              TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date, reason, working_days, current_step, created_at
       FROM requests WHERE employee_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [id]
    ),
  ]);

  return {
    employee: {
      id: e.id, code: e.code, name: e.name, position: e.position, department: e.department,
      email: e.email, phone: e.phone, contract_end_date: e.contract_end_date,
      office_name: office.rows[0] ? office.rows[0].name : null,
      supervisor_1_name: e.supervisor_1_name, supervisor_2_name: e.supervisor_2_name,
      annual_quota: e.annual_quota, quota_remaining: e.quota_remaining,
    },
    attendance: attendance.rows,
    requests: requests.rows.map((r) => ({
      ...r,
      type_name: (REQUEST_TYPES.find((t) => t.code === r.type) || {}).name || r.type,
    })),
  };
}

// Daftar rekan aktif (untuk memilih partner tukar shift)
async function colleagues(user) {
  const { rows } = await pool.query(
    `SELECT id, name, department FROM employees
     WHERE is_active AND id IS DISTINCT FROM $1::uuid ORDER BY name`,
    [user.employee_id || null]
  );
  return rows;
}

module.exports = { list, detail, colleagues };