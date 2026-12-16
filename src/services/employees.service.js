const pool = require('../config/db');
const HttpError = require('../utils/httpError');
const { hashPassword } = require('../utils/password');
const { UUID_RE, isDate, generatePassword } = require('../utils/helpers');
const schedule = require('./schedule.service');
const { toDoc } = require('./documents.service');

const bad = (message, fields) => new HttpError(422, 'VALIDATION_ERROR', message, fields);
const notFound = () => new HttpError(404, 'NOT_FOUND', 'Karyawan tidak ditemukan');
const atasanTidakValid = (message, fields) => new HttpError(422, 'SUPERVISOR_INVALID', message, fields);

// Dipakai create dan update. employeeId null saat create, karena karyawan baru
// belum punya id sehingga tidak mungkin menjadi atasan dirinya sendiri.
function checkSupervisors(employeeId, s1, s2) {
  if (employeeId && (s1 === employeeId || s2 === employeeId)) {
    throw atasanTidakValid('Karyawan tidak boleh menjadi atasan dirinya sendiri', {
      [s1 === employeeId ? 'supervisor_1' : 'supervisor_2']: 'Tidak valid',
    });
  }
  if (s1 && s2 && s1 === s2) {
    throw atasanTidakValid('Atasan 1 dan Atasan 2 tidak boleh orang yang sama', {
      supervisor_2: 'Sama dengan Atasan 1',
    });
  }
}
const text = (v) => (v === undefined ? undefined : String(v == null ? '' : v).trim());
const EMAIL_RE = /^\S+@\S+\.\S+$/;

// Dipakai juga oleh team.service.js
const SELECT_EMPLOYEES = `
  SELECT e.id, e.code, e.name, e.position, e.department, e.is_active,
         sh.id AS shift_id,
         e.supervisor_1_id, s1.name AS supervisor_1_name,
         e.supervisor_2_id, s2.name AS supervisor_2_name,
         e.contract_end_date::text AS contract_end_date,
         e.annual_quota, e.quota_remaining, e.office_id,
         e.address, e.bank_account, e.emergency_contact,
         u.email, u.phone,
         a.status AS today_status,
         to_char(a.clock_in AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD"T"HH24:MI:SS"+07:00"') AS clock_in,
         to_char(a.clock_out AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD"T"HH24:MI:SS"+07:00"') AS clock_out
  FROM employees e
  LEFT JOIN users u ON u.employee_id = e.id
  LEFT JOIN shifts sh ON sh.code = e.default_shift
  LEFT JOIN employees s1 ON s1.id = e.supervisor_1_id
  LEFT JOIN employees s2 ON s2.id = e.supervisor_2_id
  LEFT JOIN attendances a ON a.employee_id = e.id
                         AND a.work_date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date`;

function toEmployee(e) {
  return {
    id: e.id, code: e.code, name: e.name, position: e.position, department: e.department,
    is_active: e.is_active, office_id: e.office_id, shift_id: e.shift_id || null,
    supervisor_1: e.supervisor_1_id ? { id: e.supervisor_1_id, name: e.supervisor_1_name } : null,
    supervisor_2: e.supervisor_2_id ? { id: e.supervisor_2_id, name: e.supervisor_2_name } : null,
    email: e.email, phone: e.phone, contract_end_date: e.contract_end_date,
    annual_quota: e.annual_quota, quota_remaining: Number(e.quota_remaining),
    address: e.address, bank_account: e.bank_account, emergency_contact: e.emergency_contact,
    today_status: e.today_status, clock_in: e.clock_in, clock_out: e.clock_out,
  };
}

async function documentsOf(employeeIds) {
  if (!employeeIds.length) return {};
  const { rows } = await pool.query(
    `SELECT d.id, d.employee_id, d.kind, d.period, d.label, d.created_at, f.name, f.size, f.mime
     FROM employee_documents d JOIN files f ON f.id = d.file_id
     WHERE d.employee_id = ANY($1::uuid[]) ORDER BY d.created_at DESC`,
    [employeeIds]
  );
  const map = {};
  rows.forEach((d) => { (map[d.employee_id] ||= []).push(toDoc(d)); });
  return map;
}

async function list() {
  const { rows } = await pool.query(`${SELECT_EMPLOYEES} ORDER BY e.is_active DESC, e.name`);
  const docs = await documentsOf(rows.map((r) => r.id));
  return rows.map((r) => ({ ...toEmployee(r), documents: docs[r.id] || [] }));
}

async function getOne(id) {
  if (!UUID_RE.test(id)) throw notFound();
  const { rows } = await pool.query(`${SELECT_EMPLOYEES} WHERE e.id = $1`, [id]);
  if (!rows[0]) throw notFound();
  const docs = await documentsOf([id]);
  return { ...toEmployee(rows[0]), documents: docs[id] || [] };
}

// Atasan: boleh id, nama, kode, atau email. undefined = tidak diubah, kosong = dikosongkan
async function resolveRef(db, ref, label) {
  if (ref === undefined) return undefined;
  const v = String(ref == null ? '' : ref).trim();
  if (!v) return null;
  const { rows } = await db.query(
    `SELECT e.id FROM employees e LEFT JOIN users u ON u.employee_id = e.id
     WHERE e.is_active AND (e.id::text = LOWER($1) OR LOWER(e.name) = LOWER($1)
        OR LOWER(e.code) = LOWER($1) OR LOWER(u.email) = LOWER($1))`,
    [v]
  );
  if (rows.length === 0) throw bad(`${label} "${v}" tidak ditemukan`, { [label]: 'Karyawan tidak ditemukan' });
  if (rows.length > 1) throw bad(`${label} "${v}" cocok dengan lebih dari satu karyawan, pakai kode karyawan`, { [label]: 'Ambigu' });
  return rows[0].id;
}

async function resolveShiftCode(db, shiftId) {
  if (shiftId === undefined) return undefined;
  if (!shiftId) return null;
  if (!UUID_RE.test(shiftId)) throw bad('shift_id tidak valid', { shift_id: 'Tidak valid' });
  const { rows } = await db.query('SELECT code FROM shifts WHERE id = $1', [shiftId]);
  if (!rows[0]) throw bad('Shift tidak ditemukan', { shift_id: 'Tidak ditemukan' });
  return rows[0].code;
}

function parseQuota(v) {
  const n = Number(v);
  if (v === '' || v == null || !Number.isInteger(n) || n < 0 || n > 365) {
    throw bad('annual_quota harus bilangan bulat 0–365', { annual_quota: 'Tidak valid' });
  }
  return n;
}

async function create(body = {}) {
  const name = text(body.name);
  const email = (text(body.email) || '').toLowerCase();
  if (!name) throw bad('Nama wajib diisi', { name: 'Wajib diisi' });
  if (!EMAIL_RE.test(email)) throw bad('Format email tidak valid', { email: 'Tidak valid' });
  if (body.contract_end_date && !isDate(body.contract_end_date)) {
    throw bad('contract_end_date harus berformat YYYY-MM-DD', { contract_end_date: 'Tidak valid' });
  }

  const client = await pool.connect();
  let id;
  let password;
  try {
    await client.query('BEGIN');

    const dup = await client.query('SELECT 1 FROM users WHERE LOWER(email) = LOWER($1)', [email]);
    if (dup.rowCount) throw new HttpError(409, 'EMAIL_TAKEN', 'Email sudah terdaftar');

    if (body.office_id && !UUID_RE.test(body.office_id)) throw bad('office_id tidak valid', { office_id: 'Tidak valid' });
    const office = (await client.query(
      body.office_id
        ? 'SELECT id FROM offices WHERE id = $1'
        : `SELECT id FROM offices ORDER BY (name = 'Head Office') DESC, name LIMIT 1`,
      body.office_id ? [body.office_id] : []
    )).rows[0];
    if (!office) throw new HttpError(422, 'OFFICE_NOT_FOUND', 'Belum ada data kantor di database');

    const s1 = await resolveRef(client, body.supervisor_1, 'supervisor_1');
    const s2 = await resolveRef(client, body.supervisor_2, 'supervisor_2');
    checkSupervisors(null, s1, s2);
    const shiftCode = await resolveShiftCode(client, body.shift_id);

    const leave = await client.query(`SELECT value->>'annual_quota' AS q FROM settings WHERE key = 'leave'`);
    const quota = body.annual_quota != null && body.annual_quota !== ''
      ? parseQuota(body.annual_quota)
      : Number((leave.rows[0] && leave.rows[0].q) || 12);

    const next = await client.query(
      `SELECT COALESCE(MAX(NULLIF(regexp_replace(code, '\\D', '', 'g'), '')::int), 0) + 1 AS n FROM employees`
    );
    const code = `E${String(next.rows[0].n).padStart(3, '0')}`;

    const emp = await client.query(
      `INSERT INTO employees
         (code, name, position, department, office_id, supervisor_1_id, supervisor_2_id,
          contract_end_date, default_shift, annual_quota, quota_remaining,
          address, bank_account, emergency_contact)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::int, $10::int, $11, $12, $13)
       RETURNING id`,
      [code, name, text(body.position) || null, text(body.department) || null, office.id,
        s1 || null, s2 || null, body.contract_end_date || null, shiftCode || null, quota,
        text(body.address) || null, text(body.bank_account) || null, text(body.emergency_contact) || null]
    );
    id = emp.rows[0].id;

    password = generatePassword();
    await client.query(
      `INSERT INTO users (name, email, password_hash, role, employee_id, must_change_password, phone)
       VALUES ($1, $2, $3, 'employee', $4, TRUE, $5)`,
      [name, email, await hashPassword(password), id, text(body.phone) || null]
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return { employee: await getOne(id), initial_password: password };
}

async function update(id, body = {}) {
  if (!UUID_RE.test(id)) throw notFound();
  const client = await pool.connect();
  let shiftChanged = false;

  try {
    await client.query('BEGIN');

    const cur = (await client.query(
      `SELECT e.id, e.supervisor_1_id, e.supervisor_2_id, u.id AS user_id FROM employees e
       LEFT JOIN users u ON u.employee_id = e.id WHERE e.id = $1 FOR UPDATE OF e`,
      [id]
    )).rows[0];
    if (!cur) throw notFound();

    const sets = [];
    const vals = [];
    const put = (col, v) => { if (v !== undefined) { vals.push(v); sets.push(`${col} = $${vals.length}`); } };

    const name = text(body.name);
    if (name !== undefined && !name) throw bad('Nama tidak boleh kosong', { name: 'Wajib diisi' });
    put('name', name);
    put('position', text(body.position));
    put('department', text(body.department));
    put('address', text(body.address));
    put('bank_account', text(body.bank_account));
    put('emergency_contact', text(body.emergency_contact));

    if (body.contract_end_date !== undefined) {
      if (body.contract_end_date && !isDate(body.contract_end_date)) {
        throw bad('contract_end_date harus berformat YYYY-MM-DD', { contract_end_date: 'Tidak valid' });
      }
      put('contract_end_date', body.contract_end_date || null);
    }

    if (body.annual_quota !== undefined) {
      vals.push(parseQuota(body.annual_quota));
      const i = vals.length;
      // sisa kuota ikut bergeser sebesar selisih jatah baru
      sets.push(`quota_remaining = GREATEST(0, quota_remaining + ($${i}::int - annual_quota))`);
      sets.push(`annual_quota = $${i}::int`);
    }

    const refS1 = await resolveRef(client, body.supervisor_1, 'supervisor_1');
    const refS2 = await resolveRef(client, body.supervisor_2, 'supervisor_2');
    // Atasan yang tidak dikirim di body memakai nilai lama, sehingga yang
    // divalidasi adalah pasangan akhir yang benar-benar tersimpan.
    checkSupervisors(
      id,
      refS1 === undefined ? cur.supervisor_1_id : refS1,
      refS2 === undefined ? cur.supervisor_2_id : refS2
    );
    put('supervisor_1_id', refS1);
    put('supervisor_2_id', refS2);

    if (body.office_id !== undefined) {
      if (!UUID_RE.test(body.office_id)) throw bad('office_id tidak valid', { office_id: 'Tidak valid' });
      const ok = await client.query('SELECT 1 FROM offices WHERE id = $1', [body.office_id]);
      if (!ok.rowCount) throw bad('Kantor tidak ditemukan', { office_id: 'Tidak ditemukan' });
      put('office_id', body.office_id);
    }

    if (body.shift_id !== undefined) {
      put('default_shift', await resolveShiftCode(client, body.shift_id));
      shiftChanged = true;
    }

    if (sets.length) {
      await client.query(
        `UPDATE employees SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${vals.length + 1}`,
        [...vals, id]
      );
    }

    if (cur.user_id) {
      const us = [];
      const uv = [];
      const uput = (col, v) => { if (v !== undefined) { uv.push(v); us.push(`${col} = $${uv.length}`); } };

      const email = text(body.email) === undefined ? undefined : text(body.email).toLowerCase();
      if (email !== undefined) {
        if (!EMAIL_RE.test(email)) throw bad('Format email tidak valid', { email: 'Tidak valid' });
        const dup = await client.query('SELECT 1 FROM users WHERE LOWER(email) = $1 AND id <> $2', [email, cur.user_id]);
        if (dup.rowCount) throw new HttpError(409, 'EMAIL_TAKEN', 'Email sudah terdaftar');
      }
      uput('email', email);
      uput('phone', text(body.phone));
      uput('name', name);
      if (us.length) {
        await client.query(
          `UPDATE users SET ${us.join(', ')}, updated_at = NOW() WHERE id = $${uv.length + 1}`,
          [...uv, cur.user_id]
        );
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  if (shiftChanged) await schedule.resetFutureSchedules(id);
  return getOne(id);
}

async function setActive(id, active, actor) {
  if (!UUID_RE.test(id)) throw notFound();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = (await client.query(
      `SELECT e.id, u.id AS user_id FROM employees e
       LEFT JOIN users u ON u.employee_id = e.id WHERE e.id = $1 FOR UPDATE OF e`,
      [id]
    )).rows[0];
    if (!cur) throw notFound();
    if (!active && cur.user_id === actor.id) {
      throw new HttpError(409, 'CANNOT_DEACTIVATE_SELF', 'Anda tidak dapat menonaktifkan akun sendiri');
    }

    await client.query('UPDATE employees SET is_active = $2, updated_at = NOW() WHERE id = $1', [id, !!active]);
    if (cur.user_id) {
      await client.query('UPDATE users SET is_active = $2, updated_at = NOW() WHERE id = $1', [cur.user_id, !!active]);
      if (!active) {
        await client.query(
          `UPDATE refresh_tokens SET revoked_at = NOW(), updated_at = NOW()
           WHERE user_id = $1 AND revoked_at IS NULL`,
          [cur.user_id]
        );
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return getOne(id);
}

// Hapus permanen hanya bila belum punya riwayat. Selain itu: nonaktifkan.
async function remove(id, actor) {
  if (!UUID_RE.test(id)) throw notFound();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = (await client.query(
      `SELECT e.id, u.id AS user_id FROM employees e
       LEFT JOIN users u ON u.employee_id = e.id WHERE e.id = $1 FOR UPDATE OF e`,
      [id]
    )).rows[0];
    if (!cur) throw notFound();
    if (cur.user_id === actor.id) throw new HttpError(409, 'CANNOT_DELETE_SELF', 'Anda tidak dapat menghapus akun sendiri');

    const hist = await client.query(
      `SELECT (EXISTS (SELECT 1 FROM attendances WHERE employee_id = $1)
            OR EXISTS (SELECT 1 FROM requests WHERE employee_id = $1)) AS has_history`,
      [id]
    );
    if (hist.rows[0].has_history) {
      throw new HttpError(409, 'HAS_HISTORY',
        'Karyawan ini punya riwayat absensi/pengajuan sehingga tidak bisa dihapus permanen. Nonaktifkan saja.');
    }

    await client.query('DELETE FROM work_schedules WHERE employee_id = $1', [id]);
    if (cur.user_id) await client.query('DELETE FROM users WHERE id = $1', [cur.user_id]);
    await client.query('DELETE FROM employees WHERE id = $1', [id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23503') {
      throw new HttpError(409, 'HAS_HISTORY', 'Karyawan ini masih terhubung dengan data lain. Nonaktifkan saja.');
    }
    throw err;
  } finally {
    client.release();
  }
}

async function resetPassword(id) {
  if (!UUID_RE.test(id)) throw notFound();
  const user = (await pool.query('SELECT id FROM users WHERE employee_id = $1', [id])).rows[0];
  if (!user) throw new HttpError(404, 'NOT_FOUND', 'Karyawan ini belum punya akun login');

  const password = generatePassword();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE users SET password_hash = $1, must_change_password = TRUE, updated_at = NOW() WHERE id = $2`,
      [await hashPassword(password), user.id]
    );
    await client.query(
      `UPDATE refresh_tokens SET revoked_at = NOW(), updated_at = NOW()
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [user.id]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return { initial_password: password };
}

module.exports = { SELECT_EMPLOYEES, toEmployee, list, getOne, create, update, setActive, remove, resetPassword };