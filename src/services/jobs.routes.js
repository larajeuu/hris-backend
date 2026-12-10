const crypto = require('crypto');
const router = require('express').Router();
const HttpError = require('../utils/httpError');
const jobs = require('../services/jobs.service');

function guard(req, res, next) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return next(new HttpError(503, 'NOT_CONFIGURED', 'CRON_SECRET belum diisi di environment'));
  const given = (req.get('authorization') || '').replace(/^Bearer\s+/i, '') || req.get('x-cron-secret') || '';
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return next(new HttpError(401, 'UNAUTHENTICATED', 'Rahasia cron salah'));
  }
  next();
}

// Vercel Cron memanggil GET dengan "Authorization: Bearer <CRON_SECRET>"; Postman boleh POST dengan header yang sama
router.all('/daily', guard, async (req, res) => {
  res.json({ data: await jobs.runDaily() });
});

module.exports = router;