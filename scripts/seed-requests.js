require('dotenv').config();
const pool = require('../src/config/db');
const { hashPassword } = require('../src/utils/password');

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('seed-requests tidak boleh dijalankan di production');
  }

  const employeeEmail = process.env.EMPLOYEE_EMAIL || 'pegawai1@hris.com';
  const approverEmail = process.env.APPROVER_EMAIL || 'atasan1@hris.com';
  const approverPassword = process.env.APPROVER_PASSWORD;
  if (!approverPassword || approverPassword.length < 12) {
    throw new Error('APPROVER_PASSWORD wajib diisi di .env (minimal 12 karakter)');
  }

  const emp = (await pool.query(
    `SELECT e.id, e.office_id FROM users u
     JOIN employees e ON e.id = u.employee_id
     WHERE LOWER(u.email) = LOWER($1)`,
    [employeeEmail]
  )).rows[0];
  if (!emp) throw new Error('Akun pegawai uji tidak ditemukan');

  // Karyawan atasan (kode E900), dibuat bila belum ada
  let boss = (await pool.query(`SELECT id FROM employees WHERE code = 'E900'`)).rows[0];
  if (!boss) {
    boss = (await pool.query(
      `INSERT INTO employees (code, name, position, department, office_id, default_shift)
       VALUES ('E900', 'Atasan Uji', 'Manajer', 'Operasional', $1, 'morning')
       RETURNING id`,
      [emp.office_id]
    )).rows[0];
  }

  // Akun login atasan
  await pool.query(
    `INSERT INTO users (name, email, password_hash, role, employee_id)
     VALUES ('Atasan Uji', $1, $2, 'employee', $3)
     ON CONFLICT ((LOWER(email))) DO NOTHING`,
    [approverEmail, await hashPassword(approverPassword), boss.id]
  );

  // Atasan 1 untuk pegawai uji
  await pool.query(
    'UPDATE employees SET supervisor_1_id = $1, updated_at = NOW() WHERE id = $2',
    [boss.id, emp.id]
  );

  // Libur contoh. Isi daftar resmi dari ketetapan pemerintah, jangan dari ingatan
  await pool.query(
    `INSERT INTO holidays (holiday_date, name)
     VALUES ('2026-12-25', 'Hari Raya Natal')
     ON CONFLICT (holiday_date) DO NOTHING`
  );

  console.log('Seed pengajuan siap: atasan, relasi atasan, dan hari libur contoh');
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());