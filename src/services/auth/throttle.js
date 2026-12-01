// src/services/auth/throttle.js
import {
  THROTTLE_RULES,
  DEFAULT_THROTTLE_RULE,
  AUTH_MESSAGES,
  buildThrottleKey,
  evaluateThrottleRow,
} from '@/lib/authThrottle';

/**
 * Pembatas laju percobaan autentikasi berbasis database (BACKEND.md §5.4).
 *
 * Hitungan disimpan di tabel `auth_throttles` lewat RPC `bump_auth_throttle`
 * supaya tetap benar ketika aplikasi berjalan di beberapa instance serverless.
 * Kunci memakai kombinasi IP + email sehingga penyerang tidak bisa mengunci
 * akun korban dari IP lain, dan korban tidak terkunci oleh serangan orang lain.
 */

// Error dengan status HTTP agar route tinggal meneruskannya.
export class AuthThrottleError extends Error {
  constructor(message, retryAfterSeconds) {
    super(message);
    this.name = 'AuthThrottleError';
    this.status = 429;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const getRule = (scope) => THROTTLE_RULES[scope] || DEFAULT_THROTTLE_RULE;

// Tabel atau RPC throttle hilang berarti autentikasi harus ditolak.
const reportMissingTable = (error) => {
  console.error(JSON.stringify({
    level: 'error',
    scope: 'auth',
    event: 'auth_throttle_unavailable',
    message: error?.message || 'unknown',
    hint: 'Jalankan src/blueprint/auth-guard.sql agar rate limit aktif.',
  }));
};

const isMissingTableError = (error) => (
  error?.code === '42P01' ||
  error?.code === 'PGRST205' ||
  error?.code === 'PGRST202' ||
  /relation .* does not exist|could not find the table|schema cache/i.test(error?.message || '')
);

// Fungsi: menghentikan request bila storage limiter belum tersedia.
const throwIfThrottleUnavailable = (error) => {
  if (!isMissingTableError(error)) throw error;
  reportMissingTable(error);
  throw new Error('Authentication rate limiter is unavailable');
};

/**
 * Fungsi: mengambil slot percobaan secara atomik sebelum memeriksa kredensial.
 * Batas RPC satu lebih tinggi agar tepat `maxHits` request dapat diproses.
 */
export const consumeThrottleAttempt = async (client, scope, ip, email) => {
  const rule = getRule(scope);
  const key = buildThrottleKey(scope, ip, email);
  const { data, error } = await client.rpc('bump_auth_throttle', {
    p_key: key,
    p_scope: scope,
    p_window_seconds: rule.windowSeconds,
    p_max_hits: rule.maxHits + 1,
    p_lock_seconds: rule.lockSeconds,
  });
  if (error) throwIfThrottleUnavailable(error);

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !Number.isFinite(Number(row.hits))) {
    throw new Error('Authentication rate limiter returned an invalid response');
  }
  const state = { key, rule, ...evaluateThrottleRow(row, rule) };
  if (state.blocked) {
    throw new AuthThrottleError(AUTH_MESSAGES.throttled(state.retryAfterSeconds), state.retryAfterSeconds);
  }
  return state;
};

// Fungsi: menghapus hitungan setelah autentikasi atau reset berhasil.
export const clearThrottle = async (client, scope, ip, email) => {
  const key = buildThrottleKey(scope, ip, email);
  const { error } = await client.from('auth_throttles').delete().eq('id', key);
  if (!error) return true;

  console.error(JSON.stringify({
    level: 'error',
    scope: 'auth',
    event: 'auth_throttle_clear_failed',
    message: error.message || 'unknown',
  }));
  return false;
};
