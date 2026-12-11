const { put, del } = require('@vercel/blob');
const crypto = require('crypto');
const path = require('path');
const pool = require('../config/db');
const HttpError = require('../utils/httpError');
const { mimeAman } = require('../utils/fileType');

// Semua jenis file diterima, kecuali ekstensi yang bisa dieksekusi atau menjalankan skrip.
// Harus sama dengan daftar di middlewares/upload.middleware.js.
const BLOCKED_EXT = /^\.(exe|bat|cmd|com|msi|scr|sh|ps1|vbs|js|mjs|jar|apk|php|html?|svg)$/;

async function uploadFile(userId, file) {
  if (!file) {
    throw new HttpError(422, 'FILE_REQUIRED', 'File wajib diunggah');
  }

  // Ekstensi dibersihkan: hanya huruf/angka, maksimal 10 karakter
  const rawExt = path.extname(file.originalname || '').toLowerCase();
  const extension = /^\.[a-z0-9]{1,10}$/.test(rawExt) ? rawExt : '';

  if (BLOCKED_EXT.test(extension)) {
    throw new HttpError(422, 'INVALID_FILE_TYPE', 'Jenis file ini tidak diizinkan');
  }

  // MIME ditentukan ekstensi, bukan nilai dari klien. Lihat src/utils/fileType.js.
  const mime = mimeAman(extension, file.mimetype);
  const storageKey = `hris/uploads/${userId}/${crypto.randomUUID()}${extension}`;

  let blob;

  try {
    blob = await put(storageKey, file.buffer, {
      access: 'private',
      addRandomSuffix: false,
      contentType: mime,
    });

    const result = await pool.query(
      `INSERT INTO files (
        owner_user_id, storage_key, name, mime, size
      )
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id, name, size, mime`,
      [
        userId,
        blob.pathname,
        file.originalname,
        mime,
        file.size,
      ]
    );

    return {
      file_id: result.rows[0].id,
      name: result.rows[0].name,
      size: Number(result.rows[0].size),
      mime: result.rows[0].mime,
    };
  } catch (error) {
    if (blob?.pathname) {
      try {
        await del(blob.pathname, { access: 'private' });
      } catch (cleanupError) {
        console.error('Gagal membersihkan blob:', cleanupError.message);
      }
    }

    throw error;
  }
}

module.exports = { uploadFile };