
const notificationService = require('../services/notification.service');

async function list(req, res, next) {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const perPage = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.per_page, 10) || 20)
    );

    const unread = req.query.unread === 'true';

    const result = await notificationService.getNotifications(
      req.user.id,
      { page, perPage, unread }
    );

    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function markRead(req, res, next) {
  try {
    await notificationService.markNotificationsRead(
      req.user.id,
      req.body
    );

    res.json({
      message: 'Notifikasi berhasil diperbarui'
    });
  } catch (error) {
    next(error);
  }
}

module.exports = { list, markRead };
