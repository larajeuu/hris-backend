const pool = require('../config/db');
const HttpError = require('../utils/httpError');
const { UUID_RE, isDate } = require('../utils/helpers');
const schedule = require('./schedule.service');

const bad = (message, fields) => new HttpError(422, 'VALIDATION_ERROR', message, fields);

async function getSetting(db, key, fallback) {
  const { rows } = await db.query('SELECT value FROM settings WHERE key = $1', [key]);
  return rows[0] ? rows[0].value : fallback;
}

async function setSetting(db, key, value) {
  await db.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, JSON.stringify(value)]
  );
}

async function primaryOffice(db) {
  const { rows } = await db.query(
    `SELECT id, name, latitude, longitude, radius_meters FROM offices
     ORDER BY (name = 'Head Office') DESC, name LIMIT 1`
  );
  return rows[0] || null;
}

function integer(value, min, max, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw bad(`${label} harus bilangan bulat ${min}–${max}`, { [label]: 'Tidak valid' });
  }
  return n;
}

async function getMaster() {
  const [company, attendance, overtime, leave, contact, policies, weekly, shifts, holidays, office] =
    await Promise.all([
      getSetting(pool, 'company', {}),
      getSetting(pool, 'attendance', {}),
      getSetting(pool, 'overtime', {}),
      getSetting(pool, 'leave', {}),
      getSetting(pool, 'hr_contact', {}),
      getSetting(pool, 'policies', []),
      getSetting(pool, 'weekly_schedule', []),
      pool.query(
        `SELECT id, code, name,
                to_char(start_time, 'HH24:MI') AS start,
                to_char(end_time, 'HH24:MI') AS "end",
                color, late_tolerance_min
         FROM shifts ORDER BY start_time, name`
      ),
      pool.query(`SELECT holiday_date::text AS date, name FROM holidays ORDER BY holiday_date`),
      primaryOffice(pool),
    ]);

  const tolerance =
    attendance.late_tolerance_min !== undefined
      ? Number(attendance.late_tolerance_min)
      : Math.max(0, ...shifts.rows.map((s) => s.late_tolerance_min));

  return {
    company: { name: company.name || '' },
    office: office && {
      id: office.id,
      name: office.name,
      lat: Number(office.latitude),
      lng: Number(office.longitude),
      radius_m: Number(office.radius_meters),
    },
    shifts: shifts.rows,
    weekly_schedule: Array.from({ length: 7 }, (_, i) => (Array.isArray(weekly) && weekly[i]) || null),
    holidays: holidays.rows,
    attendance_rules: {
      max_accuracy_m: Number(attendance.max_accuracy_m ?? 30),
      selfie_required: !!attendance.selfie_required,
      reject_mock: !!attendance.reject_mock,
      late_tolerance_min: tolerance,
    },
    overtime: { min_minutes: Number(overtime.min_minutes ?? 30) },
    leave: { annual_quota: Number(leave.annual_quota ?? 12) },
    hr_contact: { email: contact.email || '', phone: contact.phone || '', hours: contact.hours || '' },
    policies: Array.isArray(policies) ? policies : [],
  };
}

async function updateMaster(body = {}) {
  const client = await pool.connect();
  let scheduleChanged = false;

  try {
    await client.query('BEGIN');

    if (body.company && typeof body.company.name === 'string') {
      await setSetting(client, 'company', { name: body.company.name.trim() });
    }

    if (body.hr_contact) {
      const cur = await getSetting(client, 'hr_contact', {});
      const c = body.hr_contact;
      await setSetting(client, 'hr_contact', {
        email: c.email !== undefined ? String(c.email).trim() : cur.email || '',
        phone: c.phone !== undefined ? String(c.phone).trim() : cur.phone || '',
        hours: c.hours !== undefined ? String(c.hours).trim() : cur.hours || '',
      });
    }

    if (body.policies !== undefined) {
      if (!Array.isArray(body.policies)) throw bad('policies harus berupa array');
      await setSetting(client, 'policies', body.policies);
    }

    if (body.overtime) {
      await setSetting(client, 'overtime', {
        min_minutes: integer(body.overtime.min_minutes, 0, 1440, 'min_minutes'),
      });
    }

    if (body.leave) {
      await setSetting(client, 'leave', { annual_quota: integer(body.leave.annual_quota, 0, 365, 'annual_quota') });
    }

    if (body.attendance_rules) {
      const r = body.attendance_rules;
      const next = { ...(await getSetting(client, 'attendance', {})) };
      if (r.max_accuracy_m !== undefined) next.max_accuracy_m = integer(r.max_accuracy_m, 5, 200, 'max_accuracy_m');
      if (r.selfie_required !== undefined) next.selfie_required = !!r.selfie_required;
      if (r.reject_mock !== undefined) next.reject_mock = !!r.reject_mock;
      if (r.late_tolerance_min !== undefined) {
        next.late_tolerance_min = integer(r.late_tolerance_min, 0, 120, 'late_tolerance_min');
        await client.query('UPDATE shifts SET late_tolerance_min = $1', [next.late_tolerance_min]);
      }
      await setSetting(client, 'attendance', next);
    }

    if (body.office) {
      const cur = await primaryOffice(client);
      const o = body.office;
      const name = o.name !== undefined ? String(o.name).trim() : (cur ? cur.name : '');
      const lat = o.lat !== undefined ? Number(o.lat) : (cur ? Number(cur.latitude) : NaN);
      const lng = o.lng !== undefined ? Number(o.lng) : (cur ? Number(cur.longitude) : NaN);
      const radius = o.radius_m !== undefined ? Number(o.radius_m) : (cur ? Number(cur.radius_meters) : NaN);
      if (!name) throw bad('Nama lokasi tidak boleh kosong');
      if (!(lat >= -90 && lat <= 90) || !(lng >= -180 && lng <= 180)) throw bad('Koordinat tidak valid');
      if (!(radius >= 10 && radius <= 1000)) throw bad('Radius harus 10–1000 meter');
      if (cur) {
        await client.query(
          'UPDATE offices SET name = $1, latitude = $2, longitude = $3, radius_meters = $4 WHERE id = $5',
          [name, lat, lng, radius, cur.id]
        );
      } else {
        await client.query(
          'INSERT INTO offices (name, latitude, longitude, radius_meters) VALUES ($1, $2, $3, $4)',
          [name, lat, lng, radius]
        );
      }
    }

    if (body.weekly_schedule !== undefined) {
      const w = body.weekly_schedule;
      if (!Array.isArray(w) || w.length !== 7) throw bad('weekly_schedule harus 7 elemen (Minggu sampai Sabtu)');
      const ids = [...new Set(w.filter(Boolean))];
      if (ids.some((id) => !UUID_RE.test(id))) throw bad('weekly_schedule berisi id shift yang tidak valid');
      if (ids.length) {
        const found = await client.query('SELECT id FROM shifts WHERE id = ANY($1::uuid[])', [ids]);
        if (found.rowCount !== ids.length) throw bad('Ada shift di weekly_schedule yang tidak ditemukan');
      }
      await setSetting(client, 'weekly_schedule', w.map((x) => x || null));
      scheduleChanged = true;
    }

    if (body.holidays !== undefined) {
      if (!Array.isArray(body.holidays)) throw bad('holidays harus berupa array');
      const items = body.holidays.map((h) => (typeof h === 'string' ? { date: h, name: 'Libur' } : h));
      if (items.some((h) => !h || !isDate(h.date))) throw bad('Tanggal libur harus berformat YYYY-MM-DD');
      await client.query('DELETE FROM holidays');
      if (items.length) {
        await client.query(
          `INSERT INTO holidays (holiday_date, name)
           SELECT t.d, t.n FROM unnest($1::date[], $2::text[]) AS t(d, n)
           ON CONFLICT (holiday_date) DO NOTHING`,
          [items.map((h) => h.date), items.map((h) => String(h.name || 'Libur').slice(0, 150))]
        );
      }
      scheduleChanged = true;
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  if (scheduleChanged) await schedule.resetFutureSchedules();
  return getMaster();
}

module.exports = { getMaster, updateMaster };