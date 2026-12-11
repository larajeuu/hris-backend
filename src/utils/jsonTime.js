// Semua timestamp di respons JSON memakai zona bisnis Asia/Jakarta (+07:00, tanpa DST),
// contoh 2026-11-23T08:04:11+07:00, sesuai konvensi dokumen API.
const OFFSET_MS = 7 * 60 * 60 * 1000;

function toJakartaIso(date) {
  if (Number.isNaN(date.getTime())) return null;
  return `${new Date(date.getTime() + OFFSET_MS).toISOString().slice(0, 19)}+07:00`;
}

// Dipakai sebagai "json replacer" Express. this[key] adalah nilai asli sebelum toJSON().
function jsonReplacer(key, value) {
  const raw = this[key];
  return raw instanceof Date ? toJakartaIso(raw) : value;
}

module.exports = { toJakartaIso, jsonReplacer };
