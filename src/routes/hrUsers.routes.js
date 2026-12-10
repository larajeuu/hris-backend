const router = require('express').Router();
const pool = require('../config/db');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const HttpError = require('../utils/httpError');
const { hashPassword } = require('../utils/password');
const { generatePassword } = require('../utils/helpers');

router.use(authenticate, authorize('hr'));

router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, name, email, phone, is_active FROM users WHERE role = 'hr' ORDER BY name`
  );
  res.json({ data: rows });
});

// Akun HR tanpa data karyawan (tidak absen). Password awal dikembalikan sekali.
router.post('/', async (req, res) => {
  const name = String((req.body && req.body.name) || '').trim();
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  const phone = req.body && req.body.phone ? String(req.body.phone).trim() : null;
  if (!name) throw new HttpError(422, 'VALIDATION_ERROR', 'Nama wajib diisi', { name: 'Wajib diisi' });
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'Format email tidak valid', { email: 'Tidak valid' });
  }
  const dup = await pool.query('SELECT 1 FROM users WHERE LOWER(email) = $1', [email]);
  if (dup.rowCount) throw new HttpError(409, 'EMAIL_TAKEN', 'Email sudah terdaftar');

  const password = generatePassword();
  const { rows } = await pool.query(
    `INSERT INTO users (name, email, password_hash, role, must_change_password, phone)
     VALUES ($1, $2, $3, 'hr', TRUE, $4) RETURNING id, name, email, phone`,
    [name, email, await hashPassword(password), phone]
  );
  res.status(201).json({ data: rows[0], initial_password: password });
});

module.exports = router;