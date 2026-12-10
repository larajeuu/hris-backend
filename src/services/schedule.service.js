const pool = require('../config/db');

const TODAY = `(NOW() AT TIME ZONE 'Asia/Jakarta')::date`;

async function ensureSchedules(employeeId, db = pool) {
  const [pattern, emp, days, hol] = await Promise.all([
    db.query(`SELECT value FROM settings WHERE key = 'weekly_schedule'`),
    db.query(
      `SELECT s.id AS shift_id
       FROM employees e LEFT JOIN shifts s ON s.code = e.default_shift
       WHERE e.id = $1 AND e.is_active`,
      [employeeId]
    ),
    db.query(
      `SELECT d::date::text AS date, EXTRACT(DOW FROM d)::int AS dow
       FROM generate_series(${TODAY} - 1, ${TODAY} + 13, interval '1 day') AS d`
    ),
    db.query(
      `SELECT holiday_date::text AS date FROM holidays
       WHERE holiday_date BETWEEN ${TODAY} - 1 AND ${TODAY} + 13`
    ),
  ]);

  const weekly = pattern.rows[0] && Array.isArray(pattern.rows[0].value) ? pattern.rows[0].value : [];
  if (!emp.rows[0] || !weekly.some(Boolean)) return;

  const personal = emp.rows[0].shift_id; // shift pribadi (boleh kosong = ikut perusahaan)
  const libur = new Set(hol.rows.map((r) => r.date));
  const dates = [];
  const shifts = [];

  for (const d of days.rows) {
    const companyShift = weekly[d.dow]; // 0 = Minggu, sama dengan getDay() di aplikasi
    if (!companyShift || libur.has(d.date)) continue;
    dates.push(d.date);
    shifts.push(personal || companyShift);
  }
  if (!dates.length) return;

  await db.query(
    `INSERT INTO work_schedules (employee_id, work_date, shift_id)
     SELECT $1::uuid, t.d, t.s FROM unnest($2::date[], $3::uuid[]) AS t(d, s)
     ON CONFLICT (employee_id, work_date) DO NOTHING`,
    [employeeId, dates, shifts]
  );
}

// Dipanggil saat HR mengubah pola: jadwal ke depan (yang belum ada absennya) dibuat ulang otomatis
async function resetFutureSchedules(employeeId = null, db = pool) {
  await db.query(
    `DELETE FROM work_schedules ws
     WHERE ws.work_date >= ${TODAY}
       AND ($1::uuid IS NULL OR ws.employee_id = $1::uuid)
       AND NOT EXISTS (
         SELECT 1 FROM attendances a
         WHERE a.employee_id = ws.employee_id AND a.work_date = ws.work_date
       )`,
    [employeeId]
  );
}

module.exports = { ensureSchedules, resetFutureSchedules };