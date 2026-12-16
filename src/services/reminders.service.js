const pool = require('../config/db');
const requestsService = require('./requests.service');

const HARI_PERINGATAN_KONTRAK = 30;
const HARI_KONTRAK_MENDESAK = 7;

// Pengingat tidak disimpan di tabel sendiri, melainkan dihitung dari data yang
// sudah ada: jadwal kerja hari ini, tanggal akhir kontrak, dan antrean
// persetujuan. Dengan begitu tidak ada data yang bisa basi atau kedaluwarsa.
async function getReminders(user) {
  const employeeId = user.employee_id;
  const data = [];

  if (employeeId) {
    const { rows } = await pool.query(
      `SELECT
         TO_CHAR((NOW() AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM-DD') AS hari_ini,
         EXISTS (
           SELECT 1 FROM work_schedules w
           WHERE w.employee_id = e.id
             AND w.work_date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         ) AS ada_jadwal,
         EXISTS (
           SELECT 1 FROM holidays h
           WHERE h.holiday_date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         ) AS libur,
         EXISTS (
           SELECT 1 FROM attendances a
           WHERE a.employee_id = e.id
             AND a.work_date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         ) AS sudah_absen,
         TO_CHAR(e.contract_end_date, 'YYYY-MM-DD') AS akhir_kontrak,
         (e.contract_end_date - (NOW() AT TIME ZONE 'Asia/Jakarta')::date) AS sisa_hari
       FROM employees e
       WHERE e.id = $1`,
      [employeeId]
    );

    const r = rows[0];
    if (r) {
      // Hanya mengingatkan bila hari ini memang hari kerja menurut jadwal dan
      // bukan hari libur, supaya tidak muncul pengingat palsu di hari kosong.
      if (r.ada_jadwal && !r.libur && !r.sudah_absen) {
        data.push({
          code: 'attendance_today',
          severity: 'warning',
          title: 'Belum absen masuk',
          message: 'Anda terjadwal bekerja hari ini tetapi belum melakukan clock-in.',
          date: r.hari_ini,
        });
      }

      const sisa = r.sisa_hari == null ? null : Number(r.sisa_hari);
      if (r.akhir_kontrak && sisa != null && sisa >= 0 && sisa <= HARI_PERINGATAN_KONTRAK) {
        data.push({
          code: 'contract_ending',
          severity: sisa <= HARI_KONTRAK_MENDESAK ? 'warning' : 'info',
          title: 'Kontrak akan berakhir',
          message: `Kontrak Anda berakhir pada ${r.akhir_kontrak}, ${sisa} hari lagi.`,
          date: r.akhir_kontrak,
          days_left: sisa,
        });
      }
    }
  }

  // Memakai perhitungan antrean yang sama dengan /approvals/count, termasuk
  // aturan bahwa akun HR melihat seluruh tahap bertipe hr.
  const { pending } = await requestsService.getApprovalsCount(user);
  if (pending > 0) {
    data.push({
      code: 'approvals_pending',
      severity: 'info',
      title: 'Pengajuan menunggu keputusan Anda',
      message: `Ada ${pending} pengajuan yang menunggu persetujuan Anda.`,
      count: pending,
    });
  }

  return data;
}

module.exports = { getReminders, HARI_PERINGATAN_KONTRAK };
