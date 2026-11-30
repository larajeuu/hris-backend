
const requestsService = require('../services/requests.service');

async function createRequest(req, res, next) {
  try {
    const result = await requestsService.createRequest(
      req.user.employee_id,
      req.body,
      req.get('Idempotency-Key')
    );

    res.status(201).json({
      message: 'Pengajuan berhasil dibuat',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}


async function getRequests(req, res, next) {
  try {
    const result = await requestsService.getRequests(
      req.user.employee_id,
      req.query
    );

    res.status(200).json({
      message: 'Riwayat pengajuan berhasil diambil',
      data: result.items,
      pagination: result.pagination,
    });
  } catch (err) {
    next(err);
  }
}


module.exports = { createRequest, getRequests };
