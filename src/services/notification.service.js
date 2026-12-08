
const pool = require('../config/db');
const HttpError = require('../utils/httpError');

async function createNotification({
  userId,
  event,
  title,
  body,
  deepLink = null
}) {
  const result = await pool.query(
    `INSERT INTO notifications (
      user_id, event, title, body, deep_link
    )
    VALUES ($1, $2, $3, $4, $5)
    RETURNING id, user_id, event, title, body, deep_link,
              read_at, created_at`,
    [userId, event, title, body, deepLink]
  );

  return result.rows[0];
}

async function getNotifications(userId, {
  page = 1,
  perPage = 20,
  unread = false
} = {}) {
  const offset = (page - 1) * perPage;

  const filter = unread ? 'AND read_at IS NULL' : '';

  const [items, count, unreadCount] = await Promise.all([
    pool.query(
      `SELECT id, event, title, body, deep_link,
              read_at, created_at
       FROM notifications
       WHERE user_id = $1 ${filter}
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, perPage, offset]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS total
       FROM notifications
       WHERE user_id = $1 ${filter}`,
      [userId]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS total
       FROM notifications
       WHERE user_id = $1 AND read_at IS NULL`,
      [userId]
    )
  ]);

  const total = count.rows[0].total;

  return {
    data: items.rows,
    meta: {
      unread: unreadCount.rows[0].total,
      page,
      per_page: perPage,
      total,
      total_pages: Math.ceil(total / perPage)
    }
  };
}

async function markNotificationsRead(userId, { ids, all }) {
  if (all === true) {
    await pool.query(
      `UPDATE notifications
       SET read_at = NOW()
       WHERE user_id = $1 AND read_at IS NULL`,
      [userId]
    );
    return;
  }

  if (!Array.isArray(ids) || ids.length === 0) {
    throw new HttpError(
        400,
        'VALIDATION_ERROR',
        'Parameter ids harus berupa array yang berisi UUID notifikasi'
    );
  }

  await pool.query(
    `UPDATE notifications
     SET read_at = NOW()
     WHERE user_id = $1
       AND id = ANY($2::uuid[])
       AND read_at IS NULL`,
    [userId, ids]
  );
}

module.exports = {
  createNotification,
  getNotifications,
  markNotificationsRead
};
