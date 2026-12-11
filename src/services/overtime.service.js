const pool = require('../config/db');

// Lembur hanya berasal dari pengajuan "overtime" yang sudah disetujui penuh.
// Pulang melewati jam shift tidak otomatis dihitung sebagai lembur.
// Durasi = end_time - start_time di details; end_time lebih kecil dari start_time berarti lintas tengah malam.
async function decorate(employeeId, month, result) {
  const { rows } = await pool.query(
    `SELECT r.start_date::text AS date,
            SUM(
              (EXTRACT(EPOCH FROM (
                (r.details->>'end_time')::time - (r.details->>'start_time')::time
              )) / 60)::int
              + CASE WHEN (r.details->>'end_time')::time <= (r.details->>'start_time')::time
                     THEN 1440 ELSE 0 END
            )::int AS minutes
     FROM requests r
     WHERE r.employee_id = $1
       AND r.type = 'overtime'
       AND r.status = 'approved'
       AND r.details->>'start_time' ~ '^\\d{2}:\\d{2}$'
       AND r.details->>'end_time' ~ '^\\d{2}:\\d{2}$'
       AND r.start_date >= $2::date
       AND r.start_date < ($2::date + INTERVAL '1 month')
     GROUP BY r.start_date`,
    [employeeId, `${month}-01`]
  );

  const byDate = new Map(rows.map((r) => [r.date, r.minutes]));
  result.data = result.data.map((d) => ({ ...d, overtime_minutes: byDate.get(String(d.date).slice(0, 10)) || 0 }));
  result.summary.overtime_minutes = rows.reduce((total, r) => total + r.minutes, 0);
}

module.exports = { decorate };
