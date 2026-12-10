const pool = require('../config/db');

// Lembur = menit setelah jam selesai shift sampai clock-out, dihitung bila >= batas minimal di pengaturan
async function decorate(employeeId, month, result) {
  const minRow = await pool.query(
    `SELECT COALESCE((value->>'min_minutes')::int, 30) AS m FROM settings WHERE key = 'overtime'`
  );
  const min = minRow.rows[0] ? minRow.rows[0].m : 30;

  const { rows } = await pool.query(
    `SELECT a.id,
            GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (
              a.clock_out - ((a.work_date + s.end_time
                + CASE WHEN s.is_overnight THEN INTERVAL '1 day' ELSE INTERVAL '0' END)
                AT TIME ZONE 'Asia/Jakarta')
            )) / 60))::int AS raw
     FROM attendances a JOIN shifts s ON s.id = a.shift_id
     WHERE a.employee_id = $1 AND a.clock_out IS NOT NULL
       AND a.work_date >= $2::date AND a.work_date < ($2::date + INTERVAL '1 month')`,
    [employeeId, `${month}-01`]
  );

  const byId = new Map(rows.map((r) => [r.id, r.raw >= min ? r.raw : 0]));
  result.data = result.data.map((d) => ({ ...d, overtime_minutes: byId.get(d.id) || 0 }));
  result.summary.overtime_minutes = [...byId.values()].reduce((a, b) => a + b, 0);
}

module.exports = { decorate };