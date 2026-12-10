const multer = require('multer');
const HttpError = require('../utils/httpError');

// Semua jenis file diterima (foto, PDF, Word, Excel, dan lainnya),
// kecuali ekstensi yang bisa dieksekusi atau menjalankan skrip.
const BLOCKED_EXT = /\.(exe|bat|cmd|com|msi|scr|sh|ps1|vbs|js|mjs|jar|apk|php|html?|svg)$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1,
  },
  fileFilter(req, file, callback) {
    if (BLOCKED_EXT.test(file.originalname || '')) {
      return callback(
        new HttpError(
          422,
          'INVALID_FILE_TYPE',
          'Jenis file ini tidak diizinkan'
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