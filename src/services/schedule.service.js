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
const SCHEDULE_MAX_DAYS = 31;

// Jadwal per hari untuk satu karyawan, sudah termasuk Ganti Shift dan Tukar Shift yang disetujui.
// Hari tanpa baris jadwal dianggap libur: "holiday" bila tanggal libur nasional, selain itu "weekend".
async function getSchedule(employeeId, from, to) {
  const HttpError = require('../utils/httpError');
  const { isDate } = require('../utils/helpers');

  if (!employeeId) throw new HttpError(403, 'FORBIDDEN', 'Akun ini tidak memiliki jadwal kerja');
  if (!isDate(from) || !isDate(to)) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'Parameter from dan to wajib berformat YYYY-MM-DD', {
      ...(isDate(from) ? {} : { from: ['invalid'] }),
      ...(isDate(to) ? {} : { to: ['invalid'] }),
    });
  }
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5 + 1;
  if (days < 1) throw new HttpError(422, 'INVALID_DATE_RANGE', 'Tanggal to tidak boleh sebelum from');
  if (days > SCHEDULE_MAX_DAYS) {
    throw new HttpError(422, 'VALIDATION_ERROR', `Rentang jadwal maksimal ${SCHEDULE_MAX_DAYS} hari`);
  }

  await ensureSchedules(employeeId);

  const { rows } = await pool.query(
    `SELECT d::date::text AS date,
            s.code AS shift, s.name AS shift_name,
            to_char(s.start_time, 'HH24:MI') AS start,
            to_char(s.end_time, 'HH24:MI') AS end,
            h.name AS holiday_name,
            (SELECT r.type FROM requests r
              WHERE r.status = 'approved'
                AND r.type IN ('shift_change', 'shift_swap')
                AND d::date BETWEEN r.start_date AND COALESCE(r.end_date, r.start_date)
                AND (r.employee_id = $1 OR (r.type = 'shift_swap' AND r.details->>'partner_employee_id' = $1::text))
              ORDER BY r.decided_at DESC NULLS LAST LIMIT 1) AS override_type,
            (SELECT r.id FROM requests r
              WHERE r.status = 'approved'
                AND r.type IN ('shift_change', 'shift_swap')
                AND d::date BETWEEN r.start_date AND COALESCE(r.end_date, r.start_date)
                AND (r.employee_id = $1 OR (r.type = 'shift_swap' AND r.details->>'partner_employee_id' = $1::text))
              ORDER BY r.decided_at DESC NULLS LAST LIMIT 1) AS request_id
     FROM generate_series($2::date, $3::date, interval '1 day') AS d
     LEFT JOIN work_schedules ws ON ws.employee_id = $1 AND ws.work_date = d::date
     LEFT JOIN shifts s ON s.id = ws.shift_id
     LEFT JOIN holidays h ON h.holiday_date = d::date
     ORDER BY d`,
    [employeeId, from, to]
  );

  // Jadwal harian baru dibuat otomatis sampai 13 hari ke depan. Tanggal setelahnya
  // diperkirakan dari pola mingguan perusahaan dan shift pribadi karyawan.
  const [patternRes, empRes, todayRes, shiftRes] = await Promise.all([
    pool.query(`SELECT value FROM settings WHERE key = 'weekly_schedule'`),
    pool.query(`SELECT default_shift FROM employees WHERE id = $1`, [employeeId]),
    pool.query(`SELECT (${TODAY} + 13)::text AS last_generated`),
    pool.query(`SELECT id::text AS id, code, name, to_char(start_time, 'HH24:MI') AS start,
                       to_char(end_time, 'HH24:MI') AS end FROM shifts`),
  ]);
  const weekly = patternRes.rows[0] && Array.isArray(patternRes.rows[0].value) ? patternRes.rows[0].value : [];
  const lastGenerated = todayRes.rows[0].last_generated;
  const byId = new Map(shiftRes.rows.map((x) => [x.id, x]));
  const byCode = new Map(shiftRes.rows.map((x) => [x.code, x]));
  const personal = empRes.rows[0] && byCode.get(empRes.rows[0].default_shift);

  return rows.map((r) => {
    if (!r.shift && !r.holiday_name && r.date > lastGenerated) {
      const company = weekly[new Date(`${r.date}T00:00:00Z`).getUTCDay()];
      const planned = company && (personal || byId.get(String(company)));
      if (planned) {
        return {
          date: r.date, shift: planned.code, shift_name: planned.name, start: planned.start, end: planned.end,
          source: 'default',
        };
      }
    }
    if (!r.shift) {
      return {
        date: r.date, shift: 'off', shift_name: null, start: null, end: null,
        source: r.holiday_name ? 'holiday' : 'weekend',
        ...(r.holiday_name ? { holiday_name: r.holiday_name } : {}),
      };
    }
    return {
      date: r.date, shift: r.shift, shift_name: r.shift_name, start: r.start, end: r.end,
      source: r.override_type || 'default',
      ...(r.override_type ? { request_id: r.request_id } : {}),
    };
  });
}

module.exports.getSchedule = getSchedule;
