const router = require('express').Router();
const healthController = require('../controllers/health.controller');
const profileController = require('../controllers/profile.controller');
const profileService = require('../services/profile.service');
const documentsService = require('../services/documents.service');

const authRoutes = require('./auth.routes');
const attendanceRoutes = require('./attendance.routes');
const requestTypesRoutes = require('./requestTypes.routes');
const requestsRoutes = require('./requests.routes');
const approvalRoutes = require('./approvals.routes');
const devicesRoutes = require('./devices.routes');
const notificationsRoutes = require('./notifications.routes');
const uploadsRoutes = require('./uploads.routes');
const masterRoutes = require('./master.routes');
const shiftsRoutes = require('./shifts.routes');
const employeesRoutes = require('./employees.routes');
const teamRoutes = require('./team.routes');
const documentsRoutes = require('./documents.routes');

const authenticate = require('../middlewares/authenticate');

router.get('/health', healthController.getHealth);
router.use('/auth', authRoutes);
router.use('/approvals', approvalRoutes);

router.get('/me', authenticate, profileController.getMe);
router.patch('/me', authenticate, async (req, res) => {
  res.json(await profileService.updateProfile(req.user.id, req.body || {}));
});
router.get('/me/documents', authenticate, async (req, res) => {
  res.json({ data: await documentsService.listMine(req.user.employee_id) });
});

router.use('/attendance', attendanceRoutes);
router.use('/requests', requestsRoutes);
router.use('/request-types', requestTypesRoutes);
router.use('/devices', devicesRoutes);
router.use('/notifications', notificationsRoutes);
router.use('/uploads', uploadsRoutes);

router.use('/master', masterRoutes);
router.use('/shifts', shiftsRoutes);
router.use('/employees', employeesRoutes);
router.use('/team', teamRoutes);
router.use('/documents', documentsRoutes);

module.exports = router;