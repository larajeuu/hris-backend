const attendanceService = require('../services/attendance.service');
const selfieService = require('../services/selfie.service');
const overtimeService = require('../services/overtime.service');
const { baseUrlOf } = require('../utils/helpers');

async function getToday(req, res, next) {
  try {
    res.json(await attendanceService.getToday(req.user.employee_id));
  } catch (err) {
    next(err);
  }
}

async function clockIn(req, res, next) {
  try {
    const employeeId = req.user.employee_id;
    const body = req.body || {};
    const selfieId = employeeId ? await selfieService.prepare(employeeId, body) : null;

    const result = await attendanceService.clockIn(employeeId, body);
    await selfieService.attach(result.id, selfieId);

    res.status(201).json({ message: 'Clock-in berhasil', data: result });
  } catch (err) {
    next(err);
  }
}

async function clockOut(req, res, next) {
  try {
    const result = await attendanceService.clockOut(req.user.employee_id, req.body || {});
    res.status(200).json({ message: 'Clock-out berhasil', data: result });
  } catch (err) {
    next(err);
  }
}

async function getHistory(req, res, next) {
  try {
    const employeeId = req.user.employee_id;
    const result = await attendanceService.getHistory(employeeId, req.query);
    await overtimeService.decorate(employeeId, req.query.month, result);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

async function getDetail(req, res, next) {
  try {
    const employeeId = req.user.employee_id;
    const result = await attendanceService.getDetail(employeeId, req.params.id);
    result.selfie_url = await selfieService.urlFor(req.params.id, employeeId, baseUrlOf(req));
    res.status(200).json({ data: result });
  } catch (err) {
    next(err);
  }
}

module.exports = { getToday, clockIn, clockOut, getHistory, getDetail };