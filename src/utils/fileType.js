// Penentuan dan penyajian tipe berkas unggahan.
//
// Nilai Content-Type pada bagian multipart dikirim oleh klien, jadi tidak boleh
// dipercaya: berkas bernama "laporan.png" bisa mendeklarasikan "text/html" dan
// lolos denylist ekstensi, yang hanya memeriksa nama berkas. Bila nilai itu
// disimpan lalu dipakai lagi saat menyajikan berkas secara inline, hasilnya
// adalah halaman HTML buatan pengguna yang dirender pada origin API.
//
// Dua aturan di modul ini mencegahnya: saat unggah, ekstensi yang sudah
// dibersihkan menentukan MIME; saat menyajikan, hanya tipe pasif yang boleh
// ditampilkan inline, sisanya dipaksa diunduh.

// Tipe yang dapat menjalankan skrip di peramban. Jangan pernah diumumkan apa adanya.
const MIME_AKTIF =
  /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|(text|application)\/xml|(text|application)\/(x-)?javascript|application\/ecmascript)$/i;

// Hanya tipe berikut yang ditampilkan langsung di peramban.
const INLINE_DIIZINKAN = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'application/pdf',
]);

const OCTET_STREAM = 'application/octet-stream';

// Cermin MIME_EKS pada frontend (src/api.js), supaya ekstensi yang dikirim
// aplikasi menghasilkan MIME yang sama di kedua sisi.
const MIME_PER_EKSTENSI = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.zip': 'application/zip',
};

const BENTUK_MIME_VALID = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;

// MIME yang disimpan ke tabel files. Ekstensi yang dikenal selalu menang;
// nilai dari klien hanya dipakai bila ekstensi tidak dikenal, dan tetap
// ditolak jika berupa tipe aktif atau bentuknya tidak wajar.
function mimeAman(extension, mimeDariKlien) {
  const dariEkstensi = MIME_PER_EKSTENSI[String(extension || '').toLowerCase()];
  if (dariEkstensi) return dariEkstensi;

  const nilai = String(mimeDariKlien || '')
    .toLowerCase()
    .split(';')[0]
    .trim();

  if (!BENTUK_MIME_VALID.test(nilai)) return OCTET_STREAM;
  if (MIME_AKTIF.test(nilai)) return OCTET_STREAM;
  return nilai;
}

// Header untuk setiap respons yang mengirimkan isi berkas unggahan.
function setHeaderBerkas(res, { name, mime }) {
  const tipe = String(mime || '').toLowerCase();
  const bolehInline = INLINE_DIIZINKAN.has(tipe);
  const tipeDikirim = bolehInline || !MIME_AKTIF.test(tipe) ? tipe || OCTET_STREAM : OCTET_STREAM;
  const disposisi = bolehInline ? 'inline' : 'attachment';
  const namaBerkas = encodeURIComponent(name || 'berkas');

  res.setHeader('Content-Type', tipeDikirim);
  // Tanpa nosniff, peramban dapat mengabaikan Content-Type dan mengendus isi berkas.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `${disposisi}; filename*=UTF-8''${namaBerkas}`);
  res.setHeader('Cache-Control', 'private, no-store');
}

module.exports = {
  MIME_AKTIF,
  INLINE_DIIZINKAN,
  MIME_PER_EKSTENSI,
  OCTET_STREAM,
  mimeAman,
  setHeaderBerkas,
};
