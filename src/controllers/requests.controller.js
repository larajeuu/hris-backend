
const requestsService = require('../services/requests.service');
const { baseUrlOf } = require('../utils/helpers');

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


async function getRequestDetail(req, res, next) {
  try {
    const result = await requestsService.getRequestDetail(
      req.user.employee_id,
      req.user.id,
      req.user.roles,
      req.params.id,
      baseUrlOf(req)
    );

    res.status(200).json({
      message: 'Detail pengajuan berhasil diambil',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function cancelRequest(req, res, next) {
  try {
    const result = await requestsService.cancelRequest(
      req.user.employee_id,
      req.params.id
    );

    res.status(200).json({
      message: 'Pengajuan berhasil dibatalkan',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function getApprovals(req, res, next) {
  try {
    const result = await requestsService.getApprovals(
      req.user,
      req.query
    );

    res.status(200).json({
      data: result.items,
      meta: result.meta,
    });
  } catch (err) {
    next(err);
  }
}

async function getApprovalsCount(req, res, next) {
  try {
    const result = await requestsService.getApprovalsCount(req.user);

    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

async function approveRequest(req, res, next) {
  try {
    const result = await requestsService.approveRequest(
      req.user,
      req.params.id,
      req.body || {}
    );

    res.status(200).json({
      message: 'Pengajuan berhasil disetujui',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function rejectRequest(req, res, next) {
  try {
    const result = await requestsService.rejectRequest(
      req.user,
      req.params.id,
      req.body || {}
    );

    res.status(200).json({
      message: 'Pengajuan berhasil ditolak',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createRequest,
  getRequests,
  getRequestDetail,
  cancelRequest,
  getApprovals,
  getApprovalsCount,
  approveRequest,
  rejectRequest,
};