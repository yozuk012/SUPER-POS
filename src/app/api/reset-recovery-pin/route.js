// src/app/api/reset-recovery-pin/route.js
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import { timingSafeEqual } from 'node:crypto';
import { AUTH_MESSAGES, getAuthDatabaseSchema, readClientIp, readBearerToken } from '@/lib/authThrottle';
import { logAuthEvent, readUserAgent } from '@/lib/authLog';
import { getEmailError, getRecoveryPinError, getSafeTextError } from '@/lib/authValidation';
import { findAuthUserByEmail, getMerchantPinState, saveRecoveryPin } from '@/repositories/authAccounts';
import { consumeThrottleAttempt, clearThrottle, AuthThrottleError } from '@/services/auth/throttle';

/**
 * Mengganti PIN pemulihan.
 *
 * Aturan keamanan (BACKEND.md §5.3–§5.5):
 * - Mode `self` WAJIB memakai sesi login aktif. Versi lama hanya meminta email +
 *   nama lengkap, sehingga siapa pun yang tahu nama toko bisa mengganti PIN lalu
 *   mengambil alih akun dan mengosongkan lockout. Jalur itu dihapus.
 * - Mode `support` hanya untuk CS dengan kode rahasia server, dibatasi 5 percobaan
 *   per jam per kombinasi IP + email.
 */

// Fungsi: membuat klien service-role (hanya dipakai di sisi server).
const createAdminClient = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { db: { schema: getAuthDatabaseSchema() }, auth: { autoRefreshToken: false, persistSession: false } }
);

// Fungsi: membalas error dengan kontrak JSON seragam (BACKEND.md §6.2).
const fail = (message, status, retryAfterSeconds) => {
  const headers = retryAfterSeconds ? { 'Retry-After': String(Math.max(1, retryAfterSeconds)) } : undefined;
  return NextResponse.json({ success: false, data: null, error: message }, { status, headers });
};

// Fungsi: menerjemahkan error tak terduga menjadi balasan aman.
const handleUnexpected = (error, context) => {
  if (error instanceof AuthThrottleError) {
    logAuthEvent({ event: 'throttled', outcome: 'failure', ip: context.ip, userAgent: context.userAgent, detail: context.scope });
    return fail(error.message, 429, error.retryAfterSeconds);
  }
  console.error(JSON.stringify({
    level: 'error',
    scope: 'auth',
    event: 'reset_recovery_pin_unhandled',
    message: error?.message || 'unknown',
    code: error?.code || null,
  }));
  return fail(AUTH_MESSAGES.serverError, 500);
};

// Fungsi: membandingkan kode CS tanpa membocorkan panjang/isi lewat waktu respons.
const isSupportCodeValid = (provided, expected) => {
  if (!expected || !provided) return false;
  const providedBuffer = Buffer.from(provided, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  if (providedBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(providedBuffer, expectedBuffer);
};

// Fungsi: membaca body JSON dengan aman.
const readBody = async (request) => {
  try {
    return await request.json();
  } catch {
    return null;
  }
};

// Fungsi: memastikan token Bearer milik user yang sah dan mengembalikan usernya.
const readSessionUser = async (admin, request) => {
  const token = readBearerToken(request);
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error) return null;
  return data?.user || null;
};

export async function POST(request) {
  const ip = readClientIp(request);
  const userAgent = readUserAgent(request);

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return fail(AUTH_MESSAGES.notConfigured, 503);

  const body = await readBody(request);
  if (!body) return fail(AUTH_MESSAGES.invalidBody, 400);

  const mode = body.mode;
  if (mode !== 'self' && mode !== 'support') return fail(AUTH_MESSAGES.invalidMode, 400);

  const pinError = getRecoveryPinError(body.pin, body.confirmPin);
  if (pinError) return fail(pinError, 400);

  const pin = String(body.pin).trim();
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const scope = mode === 'support' ? 'support_code' : 'pin_reset';
  const throttleEmail = email || 'support';
  const admin = createAdminClient();

  try {
    // Gerbang 1: ambil slot atomik sebelum memeriksa sesi atau kode bantuan.
    await consumeThrottleAttempt(admin, scope, ip, throttleEmail);

    let targetUser = null;

    if (mode === 'self') {
      // Gerbang 2a: identitas diambil dari sesi, bukan dari input pengguna.
      const sessionUser = await readSessionUser(admin, request);
      if (!sessionUser) {
        logAuthEvent({ event: 'pin_reset_no_session', outcome: 'failure', ip, userAgent });
        return fail(AUTH_MESSAGES.sessionRequired, 401);
      }
      if (email && email !== sessionUser.email?.toLowerCase()) {
        logAuthEvent({ event: 'pin_reset_email_mismatch', outcome: 'failure', userId: sessionUser.id, ip, userAgent });
        return fail(AUTH_MESSAGES.accountMismatch, 403);
      }
      targetUser = sessionUser;
    } else {
      // Gerbang 2b: jalur CS digerbangi kode rahasia server.
      if (!isSupportCodeValid(body.code, process.env.PIN_RESET_SUPPORT_CODE)) {
        logAuthEvent({ event: 'support_code_invalid', outcome: 'failure', ip, userAgent });
        return fail(AUTH_MESSAGES.accountMismatch, 403);
      }
      if (getEmailError(email)) return fail(AUTH_MESSAGES.invalidPayload, 400);
      const fullName = String(body.fullName || '').trim();
      if (!fullName || getSafeTextError(fullName, 'Nama lengkap')) {
        return fail(AUTH_MESSAGES.invalidPayload, 400);
      }

      targetUser = await findAuthUserByEmail(admin, email);
      const merchant = targetUser ? await getMerchantPinState(admin, targetUser.id) : null;
      const normalizeName = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
      if (!merchant || normalizeName(fullName) !== normalizeName(merchant.full_name)) {
        logAuthEvent({ event: 'support_identity_mismatch', outcome: 'failure', ip, userAgent });
        return fail(AUTH_MESSAGES.accountMismatch, 403);
      }
    }

    // Gerbang 3: simpan hash baru (bcrypt cost 10) dan bersihkan lockout lama.
    const pinHash = await bcrypt.hash(pin, 10);
    await saveRecoveryPin(admin, targetUser.id, pinHash);
    await clearThrottle(admin, scope, ip, throttleEmail);
    logAuthEvent({ event: `pin_reset_${mode}`, outcome: 'success', userId: targetUser.id, ip, userAgent });

    return NextResponse.json({ success: true, data: { updated: true }, error: null });
  } catch (error) {
    return handleUnexpected(error, { scope, ip, userAgent });
  }
}
