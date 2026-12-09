const uploadService = require('../services/upload.service');

async function uploadFile(req, res, next) {
  try {
    const result = await uploadService.uploadFile(
      req.user.id,
      req.file
    );

    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
}

module.exports = { uploadFile };