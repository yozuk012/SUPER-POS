// src/lib/authLog.js

/**
 * Audit log terstruktur untuk aktivitas autentikasi (BACKEND.md §5.7).
 *
 * Ditulis sebagai satu baris JSON agar mudah dibaca log drain (Vercel/Datadog).
 * Dilarang memasukkan password, PIN, atau token ke dalam log.
 */
export const logAuthEvent = ({ event, outcome, userId = null, ip = 'unknown', userAgent = '', detail = '' }) => {
  const entry = {
    level: outcome === 'failure' ? 'warn' : 'info',
    scope: 'auth',
    event,
    outcome,
    user_id: userId,
    ip,
    user_agent: (userAgent || '').slice(0, 180),
    detail,
    at: new Date().toISOString(),
  };
  // Satu baris JSON: tidak ada objek mentah yang bisa membocorkan isi request.
  console.info(JSON.stringify(entry));
};

// Fungsi: mengambil User-Agent klien untuk audit log.
export const readUserAgent = (request) => request?.headers?.get?.('user-agent') || '';
