const router = require('express').Router();
const attendanceController = require('../controllers/attendance.controller');
const authenticate = require('../middlewares/authenticate');

router.get('/today', authenticate, attendanceController.getToday);
router.post('/clock-in', authenticate, attendanceController.clockIn);
router.post('/clock-out', authenticate, attendanceController.clockOut);
router.get('/history', authenticate, attendanceController.getHistory);
router.get('/:id', authenticate, attendanceController.getDetail);

module.exports = router;