const pool = require('../config/db');
const HttpError = require('../utils/httpError');
const scheduleService = require('./schedule.service');
const { signFileUrl } = require('./files.service');

// Error di luar radius membawa jarak dan alternatif, supaya aplikasi bisa langsung
// menawarkan pengajuan WFH atau Dinas Luar
function outsideRadiusError(distance, radius) {
  const distanceM = Math.round(distance);
  const radiusM = Math.round(Number(radius));
  return new HttpError(
    422,
    'OUTSIDE_OFFICE_RADIUS',
    `Kamu berada ${distanceM} m dari kantor. Maksimal ${radiusM} m.`,
    undefined,
    { details: { distance_m: distanceM, radius_m: radiusM }, alternatives: ['wfh', 'business_trip'] }
  );
}

const DEFAULT_RULES = { max_accuracy_m: 30, selfie_required: true, reject_mock: true };

async function getToday(employeeId) {
  if (!employeeId) {
    throw new HttpError(403, 'FORBIDDEN', 'Akun ini tidak memiliki data absensi');
  }

  await scheduleService.ensureSchedules(employeeId);

  const [schedules, dateRes, rulesRes, officeRes, incompleteRes] = await Promise.all([
    pool.query(
      `SELECT ws.work_date::text AS work_date,
              (ws.work_date < (NOW() AT TIME ZONE 'Asia/Jakarta')::date) AS is_yesterday,
              s.code, s.is_overnight,
              to_char(s.start_time, 'HH24:MI') AS start_text,
              to_char(s.end_time, 'HH24:MI') AS end_text,
              to_char(s.start_time + make_interval(mins => s.late_tolerance_min), 'HH24:MI') AS late_after,
              ((ws.work_date + s.end_time
                + CASE WHEN s.is_overnight THEN INTERVAL '1 day' ELSE INTERVAL '0' END)
                AT TIME ZONE 'Asia/Jakarta') AS end_ts
       FROM work_schedules ws
       JOIN shifts s ON s.id = ws.shift_id
       WHERE ws.employee_id = $1
         AND ws.work_date IN ((NOW() AT TIME ZONE 'Asia/Jakarta')::date - 1,
                              (NOW() AT TIME ZONE 'Asia/Jakarta')::date)`,
      [employeeId]
    ),
    pool.query(`SELECT (NOW() AT TIME ZONE 'Asia/Jakarta')::date::text AS today`),
    pool.query(`SELECT value FROM settings WHERE key = 'attendance'`),
    pool.query(
      `SELECT o.name, o.latitude AS lat, o.longitude AS lng, o.radius_meters AS radius_m
       FROM employees e JOIN offices o ON o.id = e.office_id
       WHERE e.id = $1`,
      [employeeId]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM attendances
       WHERE employee_id = $1 AND status = 'incomplete'`,
      [employeeId]
    ),
  ]);

  const now = new Date();

  // Shift malam yang dimulai kemarin dan belum berakhir tetap dianggap hari ini
  const fromYesterday = schedules.rows.find(
    (r) => r.is_yesterday && r.is_overnight && now < r.end_ts
  );
  const fromToday = schedules.rows.find((r) => !r.is_yesterday);
  const current = fromYesterday || fromToday || null;

  let attendance = null;
  if (current) {
    const result = await pool.query(
      `SELECT status,
              to_char(clock_in AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD"T"HH24:MI:SS"+07:00"') AS clock_in,
              to_char(clock_out AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD"T"HH24:MI:SS"+07:00"') AS clock_out
       FROM attendances
       WHERE employee_id = $1 AND work_date = $2`,
      [employeeId, current.work_date]
    );
    attendance = result.rows[0] || null;
  }

  let status;
  if (attendance) status = attendance.status;
  else if (!current) status = 'off';
  else status = now > current.end_ts ? 'absent' : 'not_started';

  const rules = { ...DEFAULT_RULES, ...(rulesRes.rows[0] ? rulesRes.rows[0].value : {}) };
  const office = officeRes.rows[0] || null;

  return {
    date: current ? current.work_date : dateRes.rows[0].today,
    shift: current
      ? { code: current.code, start: current.start_text, end: current.end_text, late_after: current.late_after }
      : null,
    clock_in: attendance ? attendance.clock_in : null,
    clock_out: attendance ? attendance.clock_out : null,
    status,
    rules: {
      office,
      max_accuracy_m: rules.max_accuracy_m,
      selfie_required: rules.selfie_required,
      reject_mock: rules.reject_mock,
    },
    office, // salinan di luar rules: letak office di dokumen kontrak ambigu, hapus salah satu setelah dikonfirmasi
    incomplete_count: incompleteRes.rows[0].n,
  };
}


async function clockIn(employeeId, payload, options = {}) {
  if (!employeeId) {
    throw new HttpError(403, 'FORBIDDEN', 'Akun ini tidak memiliki data absensi');
  }

  await scheduleService.ensureSchedules(employeeId);

  const { lat, lng, accuracy_m, is_mock } = payload;

  // Validasi input
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    typeof accuracy_m !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !Number.isFinite(accuracy_m) ||
    lat < -90 || lat > 90 ||
    lng < -180 || lng > 180 ||
    accuracy_m < 0
  ) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'Koordinat atau akurasi GPS tidak valid');
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Ambil jadwal hari ini dan kunci record jadwal
    const scheduleResult = await client.query(
      `SELECT
          ws.work_date,
          s.id AS shift_id,
          s.start_time,
          s.late_tolerance_min,
          s.is_overnight
       FROM work_schedules ws
       JOIN shifts s ON s.id = ws.shift_id
       WHERE ws.employee_id = $1
         AND ws.work_date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       FOR UPDATE OF ws`,
      [employeeId]
    );

    const schedule = scheduleResult.rows[0];

    if (!schedule) {
      throw new HttpError(422, 'NO_WORK_SCHEDULE', 'Tidak ada jadwal kerja hari ini');
    }

    // Ambil kantor
    const officeResult = await client.query(
      `SELECT
          o.id,
          o.latitude,
          o.longitude,
          o.radius_meters
       FROM employees e
       JOIN offices o ON o.id = e.office_id
       WHERE e.id = $1`,
      [employeeId]
    );

    const office = officeResult.rows[0];

    if (!office) {
      throw new HttpError(422, 'OFFICE_NOT_FOUND', 'Kantor karyawan tidak ditemukan');
    }

    // Ambil aturan absensi
    const rulesResult = await client.query(
      `SELECT value FROM settings WHERE key = 'attendance'`
    );

    const rules = rulesResult.rows[0]?.value || {
      max_accuracy_m: 30,
      selfie_required: false,
      reject_mock: false,
    };

    if (accuracy_m > Number(rules.max_accuracy_m)) {
      throw new HttpError(422, 'GPS_ACCURACY_TOO_LOW', 'Akurasi GPS tidak memenuhi ketentuan');
    }

    if (rules.reject_mock && is_mock === true) {
      throw new HttpError(422, 'MOCK_LOCATION_REJECTED', 'Lokasi palsu tidak diperbolehkan');
    }

    // Hitung jarak koordinat perangkat dengan kantor (Haversine)
    const toRad = (value) => value * Math.PI / 180;
    const earthRadius = 6371000;

    const dLat = toRad(Number(office.latitude) - lat);
    const dLng = toRad(Number(office.longitude) - lng);

    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat)) *
      Math.cos(toRad(Number(office.latitude))) *
      Math.sin(dLng / 2) ** 2;

    const distance = earthRadius * 2 * Math.atan2(
      Math.sqrt(a),
      Math.sqrt(1 - a)
    );

    if (distance > Number(office.radius_meters)) {
      throw outsideRadiusError(distance, office.radius_meters);
    }

    // Hitung keterlambatan berdasarkan waktu server Asia/Jakarta
    const timeResult = await client.query(
        `SELECT
            GREATEST (
                0,
                FLOOR(
                    EXTRACT(
                        EPOCH FROM (
                            (NOW() AT TIME ZONE 'Asia/Jakarta')::time
                            -
                            ($1::time + make_interval(mins => $2))
                        )
                    ) / 60
                )
            )::int AS late_minutes`,
      [schedule.start_time, schedule.late_tolerance_min]
    );

    const lateMinutes = timeResult.rows[0].late_minutes;
    const status = lateMinutes > 0 ? 'late' : 'present';

    // Satu record per karyawan per tanggal.
    // Constraint UNIQUE juga melindungi dari request bersamaan.
    const insertResult = await client.query(
      `INSERT INTO attendances (
          employee_id,
          office_id,
          shift_id,
          work_date,
          clock_in,
          in_lat,
          in_lng,
          in_accuracy_m,
          in_distance_m,
          status,
          late_minutes
       )
       VALUES (
          $1, $2, $3,
          (NOW() AT TIME ZONE 'Asia/Jakarta')::date,
          NOW(), $4, $5, $6, $7, $8, $9
       )
       RETURNING
          id,
          to_char(clock_in AT TIME ZONE 'Asia/Jakarta',
            'YYYY-MM-DD"T"HH24:MI:SS"+07:00"') AS clock_in,
          status,
          late_minutes`,
      [
        employeeId,
        office.id,
        schedule.shift_id,
        lat,
        lng,
        accuracy_m,
        distance,
        status,
        lateMinutes,
      ]
    );

    // Selfie disimpan dalam transaksi yang sama: bila gagal, clock-in ikut dibatalkan
    if (options.selfieFileId) {
      await client.query('UPDATE attendances SET selfie_file_id = $1 WHERE id = $2', [
        options.selfieFileId,
        insertResult.rows[0].id,
      ]);
      const used = await client.query(
        'UPDATE files SET used_at = NOW() WHERE id = $1 AND used_at IS NULL',
        [options.selfieFileId]
      );
      if (used.rowCount !== 1) {
        throw new HttpError(422, 'INVALID_SELFIE', 'Foto selfie sudah dipakai, silakan ambil ulang');
      }
    }

    await client.query('COMMIT');

    return {
      ...insertResult.rows[0],
      date: insertResult.rows[0].clock_in.slice(0, 10),
      distance_m: Math.round(distance),
    };
  } catch (err) {
    await client.query('ROLLBACK');

    if (err.code === '23505') {
      throw new HttpError(409, 'ALREADY_CLOCKED_IN', 'Kamu sudah melakukan clock-in hari ini');
    }

    throw err;
  } finally {
    client.release();
  }
}


async function clockOut(employeeId, payload) {
  if (!employeeId) {
    throw new HttpError(403, 'FORBIDDEN', 'Akun ini tidak memiliki data absensi');
  }

  const { lat, lng, accuracy_m, is_mock } = payload;

  // Validasi input lokasi
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    typeof accuracy_m !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !Number.isFinite(accuracy_m) ||
    lat < -90 || lat > 90 ||
    lng < -180 || lng > 180 ||
    accuracy_m < 0
  ) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'Koordinat atau akurasi GPS tidak valid');
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Cari absensi hari ini atau kemarin (untuk shift malam)
    const attendanceResult = await client.query(
      `SELECT id, work_date, clock_in, clock_out
       FROM attendances
       WHERE employee_id = $1
         AND work_date BETWEEN
             (NOW() AT TIME ZONE 'Asia/Jakarta')::date - 1
             AND (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       ORDER BY work_date DESC
       LIMIT 1
       FOR UPDATE`,
      [employeeId]
    );

    const attendance = attendanceResult.rows[0];

    if (!attendance || !attendance.clock_in) {
      throw new HttpError(409, 'NOT_CLOCKED_IN', 'Kamu belum melakukan clock-in');
    }

    if (attendance.clock_out) {
      throw new HttpError(409, 'ALREADY_CLOCKED_OUT', 'Kamu sudah melakukan clock-out');
    }

    // Ambil kantor karyawan
    const officeResult = await client.query(
      `SELECT o.id, o.latitude, o.longitude, o.radius_meters
       FROM employees e
       JOIN offices o ON o.id = e.office_id
       WHERE e.id = $1`,
      [employeeId]
    );

    const office = officeResult.rows[0];

    if (!office) {
      throw new HttpError(422, 'OFFICE_NOT_FOUND', 'Kantor karyawan tidak ditemukan');
    }

    // Ambil aturan absensi
    const rulesResult = await client.query(
      `SELECT value FROM settings WHERE key = 'attendance'`
    );

    const rules = rulesResult.rows[0]?.value || {
      max_accuracy_m: 30,
      selfie_required: false,
      reject_mock: false,
    };

    if (accuracy_m > Number(rules.max_accuracy_m)) {
      throw new HttpError(422, 'GPS_ACCURACY_TOO_LOW', 'Akurasi GPS tidak memenuhi ketentuan');
    }

    if (rules.reject_mock && is_mock === true) {
      throw new HttpError(422, 'MOCK_LOCATION_REJECTED', 'Lokasi palsu tidak diperbolehkan');
    }

    // Hitung jarak perangkat ke kantor
    const toRad = (value) => value * Math.PI / 180;
    const earthRadius = 6371000;

    const dLat = toRad(Number(office.latitude) - lat);
    const dLng = toRad(Number(office.longitude) - lng);

    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat)) *
      Math.cos(toRad(Number(office.latitude))) *
      Math.sin(dLng / 2) ** 2;

    const distance = earthRadius * 2 * Math.atan2(
      Math.sqrt(a),
      Math.sqrt(1 - a)
    );

    if (distance > Number(office.radius_meters)) {
      throw outsideRadiusError(distance, office.radius_meters);
    }

    // Simpan waktu clock-out dari server
    const updateResult = await client.query(
      `UPDATE attendances
       SET clock_out = NOW()
       WHERE id = $1
         AND clock_out IS NULL
       RETURNING
         id,
         to_char(clock_out AT TIME ZONE 'Asia/Jakarta',
           'YYYY-MM-DD"T"HH24:MI:SS"+07:00"') AS clock_out,
         status`,
      [attendance.id]
    );

    if (!updateResult.rows[0]) {
      throw new HttpError(409, 'ALREADY_CLOCKED_OUT', 'Kamu sudah melakukan clock-out');
    }

    await client.query('COMMIT');

    return updateResult.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function getHistory(employeeId, query) {
  if (!employeeId) {
    throw new HttpError(
      403,
      'FORBIDDEN',
      'Akun ini tidak memiliki data absensi'
    );
  }

  const {
    month,
    status,
    page = '1',
    per_page = '20',
  } = query;

  // Validasi format bulan
  if (
    typeof month !== 'string' ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)
  ) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Parameter month wajib menggunakan format YYYY-MM'
    );
  }

  // Validasi bulan secara kalender
  const [year, monthNumber] = month.split('-').map(Number);

  if (year < 2000 || year > 2100 || monthNumber < 1 || monthNumber > 12) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Bulan tidak valid'
    );
  }

  // Validasi status
  const allowedStatuses = [
    'present',
    'late',
    'incomplete',
    'absent',
    'wfh',
    'business_trip',
    'leave',
    'permit',
    'off',
  ];

  if (status && !allowedStatuses.includes(status)) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Filter status tidak valid'
    );
  }

  // Validasi pagination
  const pageNumber = Number(page);
  const perPage = Number(per_page);

  if (
    !Number.isInteger(pageNumber) ||
    pageNumber < 1 ||
    !Number.isInteger(perPage) ||
    perPage < 1 ||
    perPage > 100
  ) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Parameter page atau per_page tidak valid'
    );
  }

  const offset = (pageNumber - 1) * perPage;
  const monthStart = `${month}-01`;

  // Query kondisi dipisahkan dari nilai parameter.
  // Nilai tetap menggunakan parameterized query.
  const values = [employeeId, monthStart];
  let filterSql = '';

  if (status) {
    values.push(status);
    filterSql = ` AND status = $${values.length}`;
  }

  // Ambil data dan ringkasan secara bersamaan.
  const [countResult, dataResult, summaryResult] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::int AS total
       FROM attendances
       WHERE employee_id = $1
         AND work_date >= $2::date
         AND work_date < ($2::date + INTERVAL '1 month')
         ${filterSql}`,
      values
    ),

    pool.query(
      `SELECT
          id,
          work_date::text AS date,
          to_char(
            clock_in AT TIME ZONE 'Asia/Jakarta',
            'HH24:MI'
          ) AS clock_in,
          to_char(
            clock_out AT TIME ZONE 'Asia/Jakarta',
            'HH24:MI'
          ) AS clock_out,
          status
       FROM attendances
       WHERE employee_id = $1
         AND work_date >= $2::date
         AND work_date < ($2::date + INTERVAL '1 month')
         ${filterSql}
       ORDER BY work_date DESC
       LIMIT $${values.length + 1}
       OFFSET $${values.length + 2}`,
      [...values, perPage, offset]
    ),

    pool.query(
      `SELECT
          COUNT(*) FILTER (WHERE status = 'present')::int AS present,
          COUNT(*) FILTER (WHERE status = 'late')::int AS late,
          COUNT(*) FILTER (
            WHERE status IN ('leave', 'permit')
          )::int AS leave_or_permit,
          COUNT(*) FILTER (WHERE status = 'incomplete')::int AS incomplete
       FROM attendances
       WHERE employee_id = $1
         AND work_date >= $2::date
         AND work_date < ($2::date + INTERVAL '1 month')`,
      [employeeId, monthStart]
    ),
  ]);

  const total = countResult.rows[0].total;

  return {
    summary: {
      present: summaryResult.rows[0].present,
      late: summaryResult.rows[0].late,
      leave_or_permit: summaryResult.rows[0].leave_or_permit,
      incomplete: summaryResult.rows[0].incomplete,

      // Belum dihitung sebelum sumber data overtime disambungkan.
      overtime_minutes: null,
    },

    data: dataResult.rows.map((item) => ({
      ...item,
      note: null,
      correction: {
        required: item.status === 'incomplete',
        request_id: null,
      },
    })),

    meta: {
      page: pageNumber,
      per_page: perPage,
      total,
      total_pages: Math.ceil(total / perPage),
    },
  };
}

async function getDetail(user, attendanceId, baseUrl) {
  const isHr = Array.isArray(user.roles) && user.roles.includes('hr');
  const employeeId = user.employee_id || null;

  if (!employeeId && !isHr) {
    throw new HttpError(403, 'FORBIDDEN', 'Akun ini tidak memiliki data absensi');
  }

  if (
    typeof attendanceId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(attendanceId)
  ) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'ID absensi tidak valid');
  }

  const result = await pool.query(
    `SELECT
        a.id,
        a.work_date::text AS date,
        to_char(a.clock_in AT TIME ZONE 'Asia/Jakarta',
          'YYYY-MM-DD"T"HH24:MI:SS"+07:00"') AS clock_in,
        to_char(a.clock_out AT TIME ZONE 'Asia/Jakarta',
          'YYYY-MM-DD"T"HH24:MI:SS"+07:00"') AS clock_out,
        a.status,
        a.in_distance_m AS distance_m,
        a.in_accuracy_m AS accuracy_m,
        a.selfie_file_id,
        e.name AS employee_name,
        o.name AS office_name
     FROM attendances a
     JOIN employees e ON e.id = a.employee_id
     LEFT JOIN offices o ON o.id = a.office_id
     WHERE a.id = $1
       AND (
         a.employee_id = $2::uuid
         OR $3::boolean = true
         OR e.supervisor_1_id = $2::uuid
         OR e.supervisor_2_id = $2::uuid
       )
     LIMIT 1`,
    [attendanceId, employeeId, isHr]
  );

  const attendance = result.rows[0];
  if (!attendance) {
    throw new HttpError(404, 'NOT_FOUND', 'Data absensi tidak ditemukan');
  }

  const { selfie_file_id, ...rest } = attendance;
  return {
    ...rest,
    selfie_url: selfie_file_id ? signFileUrl(selfie_file_id, baseUrl) : null,
    note: null,
  };
}

module.exports = { getToday, clockIn, clockOut, getHistory, getDetail };