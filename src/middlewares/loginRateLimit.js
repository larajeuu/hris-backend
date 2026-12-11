const HttpError = require('../utils/httpError');

// Pembatas percobaan login.
//
// Hanya respons 401 (email atau password salah) yang dihitung. Login yang berhasil,
// error validasi, dan akun nonaktif tidak memakai kuota. Ini penting karena satu
// kantor biasanya keluar lewat satu IP publik (NAT): kalau login sukses ikut
// dihitung, karyawan yang absen pagi bisa saling memblokir.
//
// Ada dua hitungan, keduanya dalam jendela 15 menit:
//   - per IP + email: menahan tebak-tebakan password pada satu akun. Satu orang
//     yang salah ketik tidak pernah mengganggu rekannya.
//   - per IP: menahan penyerang yang mencoba banyak email dari satu tempat.
//     Tidak direset oleh login sukses, supaya tidak bisa dibersihkan dengan
//     login ke akun sendiri.
//
// Disimpan di memori instance, jadi di serverless batas ini berlaku per instance.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_ACCOUNT = 10;
const MAX_PER_IP = 50;
const MAX_KEYS = 10000;

const accounts = new Map(); // "ip|email" -> { count, resetAt }
const ips = new Map(); // "ip"         -> { count, resetAt }

function clientIp(req) {
  const forwarded = String(req.get('x-forwarded-for') || '').split(',')[0].trim();
  return forwarded || req.ip || 'unknown';
}

function prune(map, now) {
  if (map.size <= MAX_KEYS) return;
  for (const [key, entry] of map) if (entry.resetAt <= now) map.delete(key);
}

// Hitungan yang masih berlaku, atau null bila jendelanya sudah lewat.
function live(map, key, now) {
  const entry = map.get(key);
  return entry && entry.resetAt > now ? entry : null;
}

function bump(map, key, now) {
  const entry = live(map, key, now) || { count: 0, resetAt: now + WINDOW_MS };
  entry.count += 1;
  map.set(key, entry);
  prune(map, now);
}

function loginRateLimit(req, res, next) {
  const now = Date.now();
  const ip = clientIp(req);
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  const accountKey = `${ip}|${email}`;

  const account = live(accounts, accountKey, now);
  const perIp = live(ips, ip, now);

  const blocked =
    (account && account.count >= MAX_PER_ACCOUNT && account) ||
    (perIp && perIp.count >= MAX_PER_IP && perIp);

  res.set('X-RateLimit-Limit', String(MAX_PER_ACCOUNT));
  res.set(
    'X-RateLimit-Remaining',
    String(Math.max(0, MAX_PER_ACCOUNT - (account ? account.count : 0)))
  );

  if (blocked) {
    res.set('Retry-After', String(Math.ceil((blocked.resetAt - now) / 1000)));
    return next(
      new HttpError(
        429,
        'RATE_LIMITED',
        'Terlalu banyak percobaan login yang gagal. Coba lagi beberapa menit lagi.'
      )
    );
  }

  // Hasil login baru diketahui setelah handler selesai.
  res.on('finish', () => {
    const done = Date.now();
    if (res.statusCode === 401) {
      bump(accounts, accountKey, done);
      bump(ips, ip, done);
    } else if (res.statusCode < 400) {
      accounts.delete(accountKey);
    }
  });

  next();
}

module.exports = loginRateLimit;
