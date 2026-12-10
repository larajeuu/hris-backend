const pool = require('../config/db');
const schedule = require('./schedule.service');

const TODAY = `(NOW() AT TIME ZONE 'Asia/Jakarta')::date`;
const endTs = (d, s) => `((${d}.work_date + ${s}.end_time
  + CASE WHEN ${s}.is_overnight THEN INTERVAL '1 day' ELSE INTERVAL '0' END) AT TIME ZONE 'Asia/Jakarta')`;

// Aman dijalankan berulang kali. Memproses 3 hari terakhir yang shift-nya sudah berakhir.
async function runDaily() {
  const emps = await pool.query('SELECT id FROM employees WHERE is_active');
  for (const e of emps.rows) {
    try { await schedule.ensureSchedules(e.id); }
    catch (err) { console.error('ensureSchedules gagal', e.id, err.message); }
  }

  // Sudah clock-in tetapi tidak clock-out sampai shift berakhir
  const incomplete = await pool.query(
    `UPDATE attendances a SET status = 'incomplete', updated_at = NOW()
     FROM shifts s
     WHERE s.id = a.shift_id AND a.clock_in IS NOT NULL AND a.clock_out IS NULL
       AND a.status IN ('present', 'late')
       AND a.work_date >= ${TODAY} - 3
       AND ${endTs('a', 's')} < NOW()`
  );

  // Terjadwal tetapi tidak ada absen: cuti/izin/WFH/dinas bila ada pengajuan disetujui, selain itu alpa
  const created = await pool.query(
    `INSERT INTO attendances (employee_id, office_id, shift_id, work_date, status)
     SELECT ws.employee_id, e.office_id, ws.shift_id, ws.work_date,
            COALESCE((
              SELECT CASE r.type
                       WHEN 'annual_leave' THEN 'leave' WHEN 'sick_leave' THEN 'leave'
                       WHEN 'bereavement_leave' THEN 'leave' WHEN 'disaster_leave' THEN 'leave'
                       WHEN 'personal_permit' THEN 'permit' WHEN 'wfh' THEN 'wfh'
                       WHEN 'business_trip' THEN 'business_trip' END
              FROM requests r
              WHERE r.employee_id = ws.employee_id AND r.status = 'approved'
                AND r.type IN ('annual_leave','sick_leave','bereavement_leave','disaster_leave',
                               'personal_permit','wfh','business_trip')
                AND ws.work_date BETWEEN r.start_date AND COALESCE(r.end_date, r.start_date)
              ORDER BY r.created_at DESC LIMIT 1
            ), 'absent')
     FROM work_schedules ws
     JOIN shifts s ON s.id = ws.shift_id
     JOIN employees e ON e.id = ws.employee_id AND e.is_active
     WHERE ws.work_date BETWEEN ${TODAY} - 3 AND ${TODAY}
       AND ${endTs('ws', 's')} < NOW()
       AND NOT EXISTS (SELECT 1 FROM attendances a WHERE a.employee_id = ws.employee_id AND a.work_date = ws.work_date)
     ON CONFLICT (employee_id, work_date) DO NOTHING`
  );

  return {
    employees_checked: emps.rowCount,
    marked_incomplete: incomplete.rowCount,
    rows_created: created.rowCount,
  };
}

module.exports = { runDaily };