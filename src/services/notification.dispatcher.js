
const notificationService = require('./notification.service');
const pushService = require('./push.service');

async function dispatchNotification(payload) {
  // Simpan ke database terlebih dahulu.
  const notification = await notificationService.createNotification(payload);

  // Push hanya best-effort. Kegagalan FCM tidak menghapus notifikasi DB.
  try {
    await pushService.sendPushToUser(
      payload.userId,
      notification
    );
  } catch (error) {
    console.error('FCM push gagal:', error.message);
  }

  return notification;
}

module.exports = { dispatchNotification };
