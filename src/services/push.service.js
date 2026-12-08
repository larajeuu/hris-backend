
const pool = require('../config/db');

async function sendPushToUser(userId, notification) {
  // Firebase diinisialisasi hanya saat fitur push digunakan.
  const admin = require('../config/firebase');

  const result = await pool.query(
    `SELECT id, push_token
     FROM devices
     WHERE user_id = $1 AND push_enabled = TRUE`,
    [userId]
  );

  if (result.rows.length === 0) {
    return { sent: 0, failed: 0 };
  }

  // Contoh token dari kontrak: fcm:xxxxxxxx
  const devices = result.rows
    .map(device => ({
      ...device,
      token: device.push_token.startsWith('fcm:')
        ? device.push_token.slice(4)
        : device.push_token
    }))
    .filter(device => device.token);

  if (devices.length === 0) {
    return { sent: 0, failed: 0 };
  }

  const response = await admin.messaging().sendEachForMulticast({
    tokens: devices.map(device => device.token),
    notification: {
      title: notification.title,
      body: notification.body
    },
    data: {
      event: String(notification.event),
      deep_link: String(notification.deep_link || ''),
      notification_id: String(notification.id)
    }
  });

  // Nonaktifkan token yang sudah tidak valid.
  const invalidTokens = [];

  response.responses.forEach((item, index) => {
    if (
      !item.success &&
      [
        'messaging/registration-token-not-registered',
        'messaging/invalid-registration-token'
      ].includes(item.error?.code)
    ) {
      invalidTokens.push(devices[index].id);
    }
  });

  if (invalidTokens.length > 0) {
    await pool.query(
      `UPDATE devices
       SET push_enabled = FALSE, updated_at = NOW()
       WHERE id = ANY($1::uuid[])`,
      [invalidTokens]
    );
  }

  return {
    sent: response.successCount,
    failed: response.failureCount
  };
}

module.exports = { sendPushToUser };
