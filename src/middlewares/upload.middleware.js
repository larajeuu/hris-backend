const multer = require('multer');
const HttpError = require('../utils/httpError');

const allowedMimeTypes = [
  'image/jpeg',
  'image/png',
  'application/pdf',
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1,
  },
  fileFilter(req, file, callback) {
    if (!allowedMimeTypes.includes(file.mimetype)) {
      return callback(
        new HttpError(
          422,
          'INVALID_FILE_TYPE',
          'Format file harus JPG, PNG, atau PDF'
        )
      );
    }

    callback(null, true);
  },
});

function handleUpload(req, res, next) {
  upload.single('file')(req, res, (error) => {
    if (!error) return next();

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        return next(
          new HttpError(413, 'FILE_TOO_LARGE', 'Ukuran file maksimal 10 MB')
        );
      }

      return next(
        new HttpError(422, 'INVALID_UPLOAD', 'File tidak dapat diproses')
      );
    }

    next(error);
  });
}

module.exports = handleUpload;