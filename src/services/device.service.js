
const pool = require('../config/db');
const HttpError = require('../utils/httpError');

async function registerDevice(userId, payload) {
  const { device_id, platform, push_token, push_enabled = true } = payload;

  if (!device_id || !platform || !push_token) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'device_id, platform, dan push_token wajib diisi'
    );
  }

  if (!['android', 'ios'].includes(platform)) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Platform harus android atau ios'
    );
  }

  const result = await pool.query(
    `INSERT INTO devices (
      user_id, device_id, platform, push_token,
      push_enabled, last_seen_at, updated_at
    )
    VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
    ON CONFLICT (user_id, device_id)
    DO UPDATE SET
      platform = EXCLUDED.platform,
      push_token = EXCLUDED.push_token,
      push_enabled = EXCLUDED.push_enabled,
      last_seen_at = NOW(),
      updated_at = NOW()
    RETURNING id, device_id, platform, push_enabled, last_seen_at`,
    [userId, device_id, platform, push_token, push_enabled]
  );

  return result.rows[0];
}

module.exports = { registerDevice };
