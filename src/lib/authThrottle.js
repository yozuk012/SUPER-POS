// src/lib/authThrottle.js
import { createHash } from 'node:crypto';

/**
 * Kebijakan pembatasan percobaan autentikasi (BACKEND.md §5.4).
 *
 * Modul ini sengaja bebas dari Supabase/Next agar bisa diuji dengan `node:test`.
 * Penyimpanan hitungan ada di database (RPC `bump_auth_throttle`) supaya tetap
 * benar walau server berjalan di banyak instance.
 */
export const THROTTLE_RULES = {
  // Login lewat Supabase Auth dipanggil dari browser; pembatas ini dipakai bila
  // login dipindah ke route server (lihat README).
  login: { maxHits: 10, windowSeconds: 900, lockSeconds: 900 },
  pin_verify: { maxHits: 5, windowSeconds: 900, lockSeconds: 900 },
  pin_update: { maxHits: 5, windowSeconds: 900, lockSeconds: 900 },
  pin_reset: { maxHits: 5, windowSeconds: 3600, lockSeconds: 3600 },
  support_code: { maxHits: 5, windowSeconds: 3600, lockSeconds: 3600 },
};

export const DEFAULT_THROTTLE_RULE = THROTTLE_RULES.pin_verify;

// Fungsi: membatasi schema server auth pada schema aplikasi yang didukung.
export const getAuthDatabaseSchema = () => (
  process.env.NEXT_PUBLIC_SUPABASE_SCHEMA === 'dev' ? 'dev' : 'public'
);

// Kunci akun setelah 3 PIN salah (perilaku lama dipertahankan).
export const MAX_PIN_ATTEMPTS = 3;
export const PIN_LOCK_SECONDS = 15 * 60;

// Fungsi: mengubah detik menjadi teks tunggu yang mudah dibaca pengguna.
const formatWait = (seconds) => {
  const total = Math.max(1, Math.ceil(Number(seconds) || 0));
  return total >= 60 ? `${Math.ceil(total / 60)} menit` : `${total} detik`;
};

/**
 * Pesan publik. Semua pesan gagal dibuat generik dan TIDAK menyebut apakah
 * sebuah email terdaftar (BACKEND.md §5.5 — anti user enumeration).
 */
export const AUTH_MESSAGES = {
  throttled: (seconds) => `Terlalu banyak percobaan. Coba lagi dalam ${formatWait(seconds)}.`,
  pinMismatch: (remaining) =>
    `Email atau PIN pemulihan tidak cocok. Sisa percobaan: ${Math.max(0, remaining)} kali.`,
  accountMismatch: 'Email, nama lengkap, atau PIN tidak cocok dengan data akun.',
  sessionRequired:
    'Reset PIN mandiri hanya tersedia saat Anda masih login di perangkat ini. Silakan hubungi CS via WhatsApp.',
  pinNotSet: 'PIN pemulihan belum diatur untuk akun ini. Silakan hubungi CS untuk bantuan.',
  notConfigured: 'Fitur reset akun belum dikonfigurasi.',
  invalidMode: 'Mode reset akun tidak valid.',
  invalidPayload: 'Email dan PIN pemulihan 6 digit wajib diisi.',
  invalidBody: 'Format permintaan tidak valid.',
  serverError: 'Permintaan tidak dapat diproses saat ini. Silakan coba lagi beberapa saat lagi.',
};

// Fungsi: mengambil IP klien dari header proxy (Vercel mengisi x-forwarded-for).
export const readClientIp = (request) => {
  const headers = request?.headers;
  const forwarded = headers?.get?.('x-forwarded-for') || '';
  const candidate = forwarded.split(',')[0].trim() || (headers?.get?.('x-real-ip') || '').trim();
  // Hanya terima bentuk IP yang wajar; selain itu jangan dipakai sebagai kunci.
  return /^[0-9a-fA-F:.]{3,45}$/.test(candidate) ? candidate : 'unknown';
};

// Fungsi: membaca token Bearer dari header Authorization.
export const readBearerToken = (request) => {
  const header = request?.headers?.get?.('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : '';
};

/**
 * Fungsi: membuat kunci throttle `scope:sha256(scope|ip|email)`.
 * Email tidak disimpan mentah di kunci agar tabel throttle tidak menjadi daftar
 * alamat email pengguna.
 */
export const buildThrottleKey = (scope, ip, email) => {
  const digest = createHash('sha256')
    .update(`${scope}|${ip || 'unknown'}|${(email || '').toLowerCase()}`)
    .digest('hex');
  return `${scope}:${digest}`;
};

/**
 * Fungsi: menerjemahkan satu baris `auth_throttles` menjadi keputusan.
 * `blocked` hanya benar bila waktu kunci masih berjalan.
 */
export const evaluateThrottleRow = (row, rule = DEFAULT_THROTTLE_RULE, now = Date.now()) => {
  const hits = Number(row?.hits) || 0;
  const lockedUntilMs = row?.locked_until ? new Date(row.locked_until).getTime() : 0;
  const blocked = Number.isFinite(lockedUntilMs) && lockedUntilMs > now;
  return {
    blocked,
    hits,
    remaining: Math.max(0, rule.maxHits - hits),
    retryAfterSeconds: blocked ? Math.ceil((lockedUntilMs - now) / 1000) : 0,
  };
};

// Fungsi: memeriksa apakah akun masih terkunci karena PIN salah berulang.
export const evaluatePinLock = (lockedUntil, now = Date.now()) => {
  const lockedUntilMs = lockedUntil ? new Date(lockedUntil).getTime() : 0;
  const locked = Number.isFinite(lockedUntilMs) && lockedUntilMs > now;
  const retryAfterSeconds = locked ? Math.ceil((lockedUntilMs - now) / 1000) : 0;
  return { locked, retryAfterSeconds, remainingMinutes: locked ? Math.ceil(retryAfterSeconds / 60) : 0 };
};
