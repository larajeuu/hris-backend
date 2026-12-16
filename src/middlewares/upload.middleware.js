const multer = require('multer');
const HttpError = require('../utils/httpError');

// Semua jenis file diterima (foto, PDF, Word, Excel, dan lainnya),
// kecuali ekstensi yang bisa dieksekusi atau menjalankan skrip.
const BLOCKED_EXT = /\.(exe|bat|cmd|com|msi|scr|sh|ps1|vbs|js|mjs|jar|apk|php|html?|svg)$/i;
const MAX_BYTES = 10 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1 },
  fileFilter(req, file, callback) {
    if (BLOCKED_EXT.test(file.originalname || '')) {
      return callback(new HttpError(422, 'INVALID_FILE_TYPE', 'Jenis file ini tidak diizinkan'));
    }
    callback(null, true);
  },
});

function multipart(req, res, next) {
  upload.single('file')(req, res, (error) => {
    if (!error) return next();

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        return next(new HttpError(413, 'FILE_TOO_LARGE', 'Ukuran file maksimal 10 MB'));
      }
      return next(new HttpError(422, 'INVALID_UPLOAD', 'File tidak dapat diproses'));
    }

    next(error);
  });
}

// Menerima dua cara:
//  1) multipart/form-data dengan field "file"
//  2) JSON: { "file_base64": "...", "file_name": "foto.jpg", "file_mime": "image/jpeg" }
function handleUpload(req, res, next) {
  const body = req.body;

  if (req.is('application/json') && body && typeof body.file_base64 === 'string') {
    const name = String(body.file_name || 'berkas').slice(0, 200);
    if (BLOCKED_EXT.test(name)) {
      return next(new HttpError(422, 'INVALID_FILE_TYPE', 'Jenis file ini tidak diizinkan'));
    }

    const buffer = Buffer.from(body.file_base64.replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (buffer.length === 0) return next(new HttpError(422, 'INVALID_UPLOAD', 'Isi file kosong'));
    if (buffer.length > MAX_BYTES) return next(new HttpError(413, 'FILE_TOO_LARGE', 'Ukuran file maksimal 10 MB'));

    req.file = {
      fieldname: 'file',
      originalname: name,
      mimetype: String(body.file_mime || 'application/octet-stream'),
      size: buffer.length,
      buffer,
    };
    return next();
  }

  return multipart(req, res, next);
}

module.exports = handleUpload;