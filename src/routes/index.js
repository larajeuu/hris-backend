const router = require('express').Router();
const healthController = require('../controllers/health.controller');

const profileService = require('../services/profile.service');
const documentsService = require('../services/documents.service');
const filesService = require('../services/files.service');
const teamService = require('../services/team.service');
const scheduleService = require('../services/schedule.service');
const requestsService = require('../services/requests.service');
const remindersService = require('../services/reminders.service');

const authenticate = require('../middlewares/authenticate');
const handleUpload = require('../middlewares/upload.middleware');
const { baseUrlOf } = require('../utils/helpers');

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
const officesRoutes = require('./offices.routes');
const hrUsersRoutes = require('./hrUsers.routes');
const jobsRoutes = require('./jobs.routes');

router.get('/health', healthController.getHealth);
router.use('/auth', authRoutes);
router.use('/approvals', approvalRoutes);

// Profil
router.get('/me', authenticate, async (req, res) => {
  res.json(await profileService.getProfile(req.user.id, baseUrlOf(req)));
});
router.patch('/me', authenticate, async (req, res) => {
  res.json(await profileService.updateProfile(req.user.id, req.body || {}, baseUrlOf(req)));
});
router.put('/me/photo', authenticate, handleUpload, async (req, res) => {
  res.json(await profileService.setPhoto(req.user.id, req.file, baseUrlOf(req)));
});
router.delete('/me/photo', authenticate, async (req, res) => {
  res.json(await profileService.removePhoto(req.user.id, baseUrlOf(req)));
});
// Jadwal shift per hari (maks 31 hari), sudah termasuk Ganti/Tukar Shift yang disetujui
router.get('/me/schedule', authenticate, async (req, res) => {
  res.json({ data: await scheduleService.getSchedule(req.user.employee_id, req.query.from, req.query.to) });
});
router.get('/me/documents', authenticate, async (req, res) => {
  res.json({ data: await documentsService.listMine(req.user.employee_id) });
});
// Data pribadi sensitif, terpisah dari GET /me supaya tidak ikut di tiap layar
router.get('/me/personal-data', authenticate, async (req, res) => {
  res.json(await profileService.getPersonalData(req.user.id));
});

// Slip gaji milik sendiri, opsional disaring per tahun lewat ?year=YYYY
router.get('/payslips', authenticate, async (req, res) => {
  res.json({ data: await documentsService.listPayslips(req.user.employee_id, req.query) });
});
// Klaim reimbursement milik sendiri beserta status persetujuan pembayarannya
router.get('/reimbursements', authenticate, async (req, res) => {
  res.json(await requestsService.getReimbursements(req.user.employee_id, req.query));
});
// Pengingat absensi, kontrak, dan persetujuan; dihitung saat diminta
router.get('/reminders', authenticate, async (req, res) => {
  res.json({ data: await remindersService.getReminders(req.user) });
});

router.get('/colleagues', authenticate, async (req, res) => {
  res.json({ data: await teamService.colleagues(req.user) });
});

// Tautan berkas bertanda tangan (lampiran, selfie, foto)
router.get('/files/:id/link', authenticate, async (req, res) => {
  res.json(await filesService.createLink(req.user, req.params.id, baseUrlOf(req)));
});
router.get('/files/:id/content', async (req, res) => {
  await filesService.streamFile(req.params.id, req.query.token, res);
});

router.use('/attendance', attendanceRoutes);
router.use('/requests', requestsRoutes);
router.use('/request-types', requestTypesRoutes);
router.use('/devices', devicesRoutes);
router.use('/notifications', notificationsRoutes);
router.use('/uploads', uploadsRoutes);

router.use('/master', masterRoutes);
router.use('/shifts', shiftsRoutes);
router.use('/offices', officesRoutes);
router.use('/employees', employeesRoutes);
router.use('/hr-users', hrUsersRoutes);
router.use('/team', teamRoutes);
router.use('/documents', documentsRoutes);
router.use('/jobs', jobsRoutes);

module.exports = router;