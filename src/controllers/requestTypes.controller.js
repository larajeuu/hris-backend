const requestTypesService = require('../services/requestTypes.service');

async function getRequestTypes(req, res, next) {
  try {
    const data = await requestTypesService.getRequestTypes(
      req.user.employee_id
    );

    res.json({ data });
  } catch (err) {
    next(err);
  }
}

module.exports = { getRequestTypes };