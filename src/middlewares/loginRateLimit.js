const HttpError = require('../utils/httpError');

// Batas percobaan login per IP: 10 kali per 15 menit.
// Disimpan di memori instance, jadi di serverless batas ini berlaku per instance
// (cukup untuk menahan tebak-tebakan password sederhana).
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const hits = new Map();

function clientIp(req) {
  const forwarded = String(req.get('x-forwarded-for') || '').split(',')[0].trim();
  return forwarded || req.ip || 'unknown';
}

function loginRateLimit(req, res, next) {
  const now = Date.now();
  const key = clientIp(req);

  if (hits.size > 10000) {
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }

  let entry = hits.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + WINDOW_MS };
    hits.set(key, entry);
  }
  entry.count += 1;

  const remaining = Math.max(0, MAX_ATTEMPTS - entry.count);
  res.set('X-RateLimit-Remaining', String(remaining));

  if (entry.count > MAX_ATTEMPTS) {
    res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
    return next(new HttpError(429, 'RATE_LIMITED', 'Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.'));
  }
  next();
}

module.exports = loginRateLimit;
