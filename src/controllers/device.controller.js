
const deviceService = require('../services/device.service');

async function register(req, res, next) {
  try {
    const device = await deviceService.registerDevice(
      req.user.id,
      req.body
    );

    res.status(200).json({
      data: device
    });
  } catch (error) {
    next(error);
  }
}

module.exports = { register };
