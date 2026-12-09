const router = require('express').Router();

const authenticate = require('../middlewares/authenticate');
const handleUpload = require('../middlewares/upload.middleware');
const uploadController = require('../controllers/upload.controller');

router.post(
  '/',
  authenticate,
  handleUpload,
  uploadController.uploadFile
);

module.exports = router;