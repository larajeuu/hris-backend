const { put, del } = require('@vercel/blob');
const crypto = require('crypto');
const path = require('path');
const pool = require('../config/db');
const HttpError = require('../utils/httpError');

async function uploadFile(userId, file) {
  if (!file) {
    throw new HttpError(422, 'FILE_REQUIRED', 'File wajib diunggah');
  }

  const extension = path.extname(file.originalname).toLowerCase();
  const allowedExtensions = {
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/png': ['.png'],
    'application/pdf': ['.pdf'],
  };

  if (!allowedExtensions[file.mimetype]?.includes(extension)) {
    throw new HttpError(
      422,
      'INVALID_FILE_TYPE',
      'Ekstensi file tidak sesuai dengan formatnya'
    );
  }

  const storageKey = `hris/uploads/${userId}/${crypto.randomUUID()}${extension}`;

  let blob;

  try {
    blob = await put(storageKey, file.buffer, {
      access: 'private',
      addRandomSuffix: false,
      contentType: file.mimetype,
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
        file.mimetype,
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