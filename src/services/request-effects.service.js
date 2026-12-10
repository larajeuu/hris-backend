const HttpError = require('../utils/httpError');
const { UUID_RE, isTime } = require('../utils/helpers');
const schedule = require('./schedule.service');

const bad = (code, message) => new HttpError(422, code, message);

// Hari kerja (Senin–Jumat, di luar hari libur) pada rentang tanggal sebuah pengajuan
async function workingDaysOf(db, requestId) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n
     FROM requests r, generate_series(r.start_date, r.end_date, interval '1 day') AS d
     WHERE r.id = $1 AND EXTRACT(ISODOW FROM d) < 6
       AND d::date NOT IN (SELECT holiday_date FROM holidays)`,
    [requestId]
  );
  return rows[0].n;
}

// Dipanggil saat pengajuan dibuat: simpan jumlah hari kerja dan cek kuota
async function setWorkingDays(client, requestId, type, employeeId) {
  if (type.date_mode !== 'range') return;
  const n = await workingDaysOf(client, requestId);

  if ((type.consumes_quota || /_leave$/.test(type.code)) && n < 1) {
    throw bad('NO_WORKING_DAYS', 'Rentang tanggal tidak mengandung hari kerja');
  }
  if (type.consumes_quota) {
    const q = await client.query(
      `SELECT e.quota_remaining - COALESCE((
                SELECT SUM(working_days) FROM requests
                WHERE employee_id = e.id AND type = 'annual_leave'
                  AND status = 'pending' AND id <> $2), 0) AS available
       FROM employees e WHERE e.id = $1`,
      [employeeId, requestId]
    );
    if (!q.rows[0] || Number(q.rows[0].available) < n) {
      throw bad('QUOTA_INSUFFICIENT', 'Sisa kuota cuti tidak mencukupi');
    }
  }
  await client.query('UPDATE requests SET working_days = $2 WHERE id = $1', [requestId, n]);
}

async function applyPersonalData(client, request, d) {
  const value = String(d.new_value || '').trim();
  const columns = { address: 'address', bank_account: 'bank_account', emergency_contact: 'emergency_contact' };

  if (columns[d.field]) {
    await client.query(
      `UPDATE employees SET ${columns[d.field]} = $1, updated_at = NOW() WHERE id = $2`,
      [value, request.employee_id]
    );
  } else if (d.field === 'phone') {
    await client.query('UPDATE users SET phone = $1, updated_at = NOW() WHERE employee_id = $2', [value, request.employee_id]);
  } else if (d.field === 'email') {
    const email = value.toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw bad('INVALID_EMAIL', 'Format email pada pengajuan tidak valid');
    const dup = await client.query(
      'SELECT 1 FROM users WHERE LOWER(email) = $1 AND employee_id IS DISTINCT FROM $2::uuid',
      [email, request.employee_id]
    );
    if (dup.rowCount) throw new HttpError(409, 'EMAIL_TAKEN', 'Email baru sudah dipakai akun lain');
    await client.query('UPDATE users SET email = $1, updated_at = NOW() WHERE employee_id = $2', [email, request.employee_id]);
  }
}

// Ganti shift: hanya hari kerja (menurut pola mingguan, bukan libur) dan yang belum ada absennya
async function applyShiftChange(client, request, d) {
  const shift = await client.query('SELECT id FROM shifts WHERE id::text = $1 OR code = $1', [String(d.target_shift || '')]);
  if (!shift.rows[0]) throw bad('SHIFT_NOT_FOUND', 'Shift tujuan pada pengajuan tidak ditemukan');

  await client.query(
    `INSERT INTO work_schedules (employee_id, work_date, shift_id)
     SELECT r.employee_id, d::date, $2::uuid
     FROM requests r, generate_series(r.start_date, r.end_date, interval '1 day') AS d
     WHERE r.id = $1
       AND ((SELECT value FROM settings WHERE key = 'weekly_schedule') ->> (EXTRACT(DOW FROM d)::int)) IS NOT NULL
       AND d::date NOT IN (SELECT holiday_date FROM holidays)
       AND NOT EXISTS (SELECT 1 FROM attendances a WHERE a.employee_id = r.employee_id AND a.work_date = d::date)
     ON CONFLICT (employee_id, work_date) DO UPDATE SET shift_id = EXCLUDED.shift_id, updated_at = NOW()`,
    [request.id, shift.rows[0].id]
  );
}

async function applyShiftSwap(client, request, d) {
  const partner = d.partner_employee_id;
  if (!UUID_RE.test(partner)) throw bad('INVALID_PARTNER', 'Rekan tukar shift tidak valid');

  await schedule.ensureSchedules(request.employee_id, client);
  await schedule.ensureSchedules(partner, client);

  const { rows } = await client.query(
    `SELECT ws.id, ws.employee_id, ws.shift_id
     FROM work_schedules ws JOIN requests r ON r.id = $1
     WHERE ws.work_date = r.start_date AND ws.employee_id IN (r.employee_id, $2::uuid)
     FOR UPDATE OF ws`,
    [request.id, partner]
  );
  if (rows.length !== 2) throw bad('SCHEDULE_MISSING', 'Salah satu karyawan tidak punya jadwal pada tanggal tersebut');

  await client.query('UPDATE work_schedules SET shift_id = $2, updated_at = NOW() WHERE id = $1', [rows[0].id, rows[1].shift_id]);
  await client.query('UPDATE work_schedules SET shift_id = $2, updated_at = NOW() WHERE id = $1', [rows[1].id, rows[0].shift_id]);
}

async function applyCorrection(client, request, d) {
  if (!UUID_RE.test(d.attendance_id) || !isTime(d.start_time) || !isTime(d.end_time)) {
    throw bad('INVALID_CORRECTION', 'Data koreksi absen tidak lengkap (attendance_id, start_time, end_time)');
  }
  const r = await client.query(
    `UPDATE attendances a SET
       clock_in = ((a.work_date + $2::time) AT TIME ZONE 'Asia/Jakarta'),
       clock_out = ((a.work_date + $3::time
          + CASE WHEN $3::time < $2::time THEN INTERVAL '1 day' ELSE INTERVAL '0' END) AT TIME ZONE 'Asia/Jakarta'),
       late_minutes = GREATEST(0, FLOOR(EXTRACT(EPOCH FROM
          ($2::time - (s.start_time + make_interval(mins => s.late_tolerance_min)))) / 60))::int,
       status = CASE WHEN $2::time > (s.start_time + make_interval(mins => s.late_tolerance_min))
                     THEN 'late' ELSE 'present' END,
       updated_at = NOW()
     FROM shifts s
     WHERE s.id = a.shift_id AND a.id = $1 AND a.employee_id = $4`,
    [d.attendance_id, d.start_time, d.end_time, request.employee_id]
  );
  if (!r.rowCount) throw bad('ATTENDANCE_NOT_FOUND', 'Data absensi yang dikoreksi tidak ditemukan');
}

async function applyApproved(client, request) {
  const d = request.details || {};
  switch (request.type) {
    case 'personal_data_change': return applyPersonalData(client, request, d);
    case 'shift_change': return applyShiftChange(client, request, d);
    case 'shift_swap': return applyShiftSwap(client, request, d);
    case 'attendance_correction': return applyCorrection(client, request, d);
    default: return undefined; // cuti/izin/WFH/dinas dicatat ke absensi oleh job harian
  }
}

module.exports = { workingDaysOf, setWorkingDays, applyApproved };