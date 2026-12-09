const router = require('express').Router();
const healthController = require('../controllers/health.controller');
const profileController = require('../controllers/profile.controller');

const authRoutes = require('./auth.routes');
const attendanceRoutes = require('./attendance.routes');
const requestTypesRoutes = require('./requestTypes.routes');
const requestsRoutes = require('./requests.routes');
const approvalRoutes = require('./approvals.routes');

const authenticate = require('../middlewares/authenticate');

const devicesRoutes = require('./devices.routes');
const notificationsRoutes = require('./notifications.routes');
const uploadsRoutes = require('./uploads.routes');

router.get('/health', healthController.getHealth);
router.use('/auth', authRoutes);
router.use('/approvals', approvalRoutes);
router.get('/me', authenticate, profileController.getMe);
router.use('/attendance', attendanceRoutes);
router.use('/requests', requestsRoutes);
router.use('/request-types', requestTypesRoutes);
router.use('/devices', devicesRoutes);
router.use('/notifications', notificationsRoutes);
router.use('/uploads', uploadsRoutes);

module.exports = router;