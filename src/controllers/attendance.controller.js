const attendanceService = require('../services/attendance.service');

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

    const result = await attendanceService.clockIn(
      employeeId,
      req.body
    );

    res.status(201).json({
      message: 'Clock-in berhasil',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function clockOut(req, res, next) {
  try {
    const employeeId = req.user.employee_id;

    const result = await attendanceService.clockOut(
      employeeId,
      req.body
    );

    res.status(200).json({
      message: 'Clock-out berhasil',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function getHistory(req, res, next) {
  try {
    const employeeId = req.user.employee_id;

    const result = await attendanceService.getHistory(
      employeeId,
      req.query
    );

    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

async function getDetail(req, res, next) {
  try {
    const employeeId = req.user.employee_id;
    const attendanceId = req.params.id;

    const result = await attendanceService.getDetail(
      employeeId,
      attendanceId
    );

    res.status(200).json({
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { getToday, clockIn, clockOut, getHistory, getDetail };