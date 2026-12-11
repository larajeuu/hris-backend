// Pengiriman email transaksional.
//
// Memakai HTTP API penyedia, bukan SMTP: pada lingkungan serverless seperti
// Vercel, koneksi SMTP yang berumur panjang sering bermasalah, sementara
// request HTTP selesai dalam satu panggilan. Konsekuensinya tidak ada
// dependensi baru, karena fetch sudah tersedia global di Node 18+.
//
// Penyedia dipilih dari environment variable yang terisi. Bila tidak ada yang
// terisi, modul ini berperilaku seperti sebelumnya: di luar production tautan
// dicetak ke log agar pengembangan tetap jalan, dan di production hanya
// memberi peringatan. Jadi deployment tanpa konfigurasi email tidak rusak,
// hanya tidak mengirim.
//
// Nilai kunci API tidak pernah ditulis ke log.

const TIMEOUT_MS = 10000;
const RESET_TTL_MENIT = 30;

const FROM = process.env.MAIL_FROM || 'HRIS <onboarding@resend.dev>';
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const BREVO_API_KEY = process.env.BREVO_API_KEY;

// "HRIS <no-reply@contoh.com>" -> { nama, email }
function uraikanFrom(nilai) {
  const m = /^\s*(.*?)\s*<\s*([^>]+)\s*>\s*$/.exec(nilai);
  if (m) return { nama: m[1] || 'HRIS', email: m[2] };
  return { nama: 'HRIS', email: String(nilai).trim() };
}

function penyedia() {
  if (RESEND_API_KEY) return 'resend';
  if (BREVO_API_KEY) return 'brevo';
  return null;
}

async function postJson(url, headers, payload) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!response.ok) {
    // Isi respons error penyedia tidak memuat kunci API, tetapi tetap dipotong
    // agar log tidak membengkak.
    const detail = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status} ${detail.slice(0, 300)}`);
  }

  return response;
}

async function kirimEmail({ to, subject, html, text }) {
  const nama = penyedia();
  if (!nama) throw new Error('Penyedia email belum dikonfigurasi');

  const from = uraikanFrom(FROM);

  if (nama === 'resend') {
    await postJson(
      'https://api.resend.com/emails',
      { Authorization: `Bearer ${RESEND_API_KEY}` },
      { from: FROM, to: [to], subject, html, text }
    );
    return;
  }

  await postJson(
    'https://api.brevo.com/v3/smtp/email',
    { 'api-key': BREVO_API_KEY },
    {
      sender: { name: from.nama, email: from.email },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }
  );
}

function escapeHtml(nilai) {
  return String(nilai)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Aplikasi mobile meminta pengguna mengetikkan kode reset (lihat
// LupaPasswordScreen: "Masukkan kode yang dikirim ke email Anda"), bukan
// membuka deep link. Karena itu kode ditampilkan menonjol dan mudah disalin.
// Tautan hanya disertakan bila PASSWORD_RESET_URL memang berupa URL web;
// skema seperti hris:// tidak dapat diklik dari email dan hanya membingungkan.
function badanResetPassword({ link, code }) {
  const bisaDiklik = /^https?:\/\//i.test(String(link || ''));
  const kode = escapeHtml(code);

  const text = [
    'Permintaan atur ulang password HRIS',
    '',
    'Kode reset Anda:',
    code,
    '',
    'Buka aplikasi HRIS, pilih Lupa Password, lalu masukkan kode di atas',
    'beserta password baru Anda.',
    '',
    `Kode berlaku ${RESET_TTL_MENIT} menit dan hanya dapat dipakai satu kali.`,
    'Bila Anda tidak meminta hal ini, abaikan email ini; password Anda tidak berubah.',
  ]
    .concat(bisaDiklik ? ['', 'Atau buka tautan ini:', link] : [])
    .join('\n');

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1f2933">
  <p>Kami menerima permintaan untuk mengatur ulang password akun HRIS Anda.</p>
  <p style="margin-bottom:6px">Kode reset Anda:</p>
  <p style="margin:0 0 14px"><code style="display:inline-block;padding:12px 16px;background:#f3f4f6;border:1px solid #d9dde3;border-radius:6px;font-family:Consolas,Menlo,monospace;font-size:15px;word-break:break-all">${kode}</code></p>
  <p>Buka aplikasi HRIS, pilih <strong>Lupa Password</strong>, lalu masukkan kode di atas beserta password baru Anda.</p>
  <p style="font-size:13px;color:#52606d">Kode berlaku ${RESET_TTL_MENIT} menit dan hanya dapat dipakai satu kali. Bila Anda tidak meminta hal ini, abaikan email ini; password Anda tidak berubah.</p>${
    bisaDiklik
      ? `
  <p style="font-size:13px;color:#52606d">Atau buka tautan ini:<br><a href="${escapeHtml(link)}" style="word-break:break-all">${escapeHtml(link)}</a></p>`
      : ''
  }
</div>`;

  return { text, html };
}

async function sendPasswordResetEmail(to, { link, code }) {
  if (!penyedia()) {
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[MAIL-DEV] Reset password untuk ${to}: kode=${code} tautan=${link}`);
      return;
    }
    console.warn('[MAIL] Layanan email belum dikonfigurasi, email tidak dikirim');
    return;
  }

  const { text, html } = badanResetPassword({ link, code });
  await kirimEmail({
    to,
    subject: 'Atur ulang password HRIS',
    html,
    text,
  });

  // Alamat tujuan tidak dicatat utuh, dan tautan tidak pernah dicatat.
  console.log(`[MAIL] Email reset password terkirim via ${penyedia()}`);
}

module.exports = { sendPasswordResetEmail, kirimEmail, badanResetPassword, penyedia };
