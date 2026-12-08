
const router = require('express').Router();
const authenticate = require('../middlewares/authenticate');
const notificationController = require('../controllers/notification.controller');

router.use(authenticate);

router.get('/', notificationController.list);

// Sementara menggunakan PATCH /read.
// Cocokkan path dan HTTP method ini dengan kontrak final dari PM.
router.patch('/read', notificationController.markRead);

module.exports = router;
