// src/app/api/reset-password-with-pin/route.js
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import {
  AUTH_MESSAGES,
  getAuthDatabaseSchema,
  MAX_PIN_ATTEMPTS,
  PIN_LOCK_SECONDS,
  evaluatePinLock,
  readClientIp,
} from '@/lib/authThrottle';
import { logAuthEvent, readUserAgent } from '@/lib/authLog';
import { getEmailError, getNewPasswordError, getRecoveryPinError } from '@/lib/authValidation';
import {
  clearPinFailures,
  findAuthUserByEmail,
  getMerchantPinState,
  registerPinFailure,
  updateUserPassword,
} from '@/repositories/authAccounts';
import { consumeThrottleAttempt, clearThrottle, AuthThrottleError } from '@/services/auth/throttle';

// Hash bcrypt valid tanpa pemilik. Dipakai agar `bcrypt.compare` tetap berjalan
// saat email tidak terdaftar, sehingga waktu respons tidak membocorkan
// keberadaan akun (BACKEND.md §5.5).
const DUMMY_PIN_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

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

// Fungsi: menerjemahkan error tak terduga menjadi balasan aman tanpa detail internal.
const handleUnexpected = (error, context) => {
  if (error instanceof AuthThrottleError) {
    logAuthEvent({ event: 'throttled', outcome: 'failure', ip: context.ip, userAgent: context.userAgent, detail: context.scope });
    return fail(error.message, 429, error.retryAfterSeconds);
  }
  console.error(JSON.stringify({
    level: 'error',
    scope: 'auth',
    event: 'reset_password_unhandled',
    message: error?.message || 'unknown',
    code: error?.code || null,
  }));
  return fail(AUTH_MESSAGES.serverError, 500);
};

// Fungsi: membaca body JSON dengan aman (body rusak tidak boleh menjadi 500).
const readBody = async (request) => {
  try {
    return await request.json();
  } catch {
    return null;
  }
};

export async function POST(request) {
  const ip = readClientIp(request);
  const userAgent = readUserAgent(request);

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return fail(AUTH_MESSAGES.notConfigured, 503);

  const body = await readBody(request);
  if (!body) return fail(AUTH_MESSAGES.invalidBody, 400);

  const mode = body.mode;
  if (mode !== 'verify' && mode !== 'update') return fail(AUTH_MESSAGES.invalidMode, 400);

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (getEmailError(email) || getRecoveryPinError(pin)) return fail(AUTH_MESSAGES.invalidPayload, 400);
  if (mode === 'update') {
    const passwordError = getNewPasswordError(password);
    if (passwordError) return fail(passwordError, 400);
  }

  const scope = mode === 'verify' ? 'pin_verify' : 'pin_update';
  const admin = createAdminClient();

  try {
    // Gerbang 1: ambil slot atomik sebelum mencari akun atau memeriksa PIN.
    await consumeThrottleAttempt(admin, scope, ip, email);

    const user = await findAuthUserByEmail(admin, email);
    const merchant = user ? await getMerchantPinState(admin, user.id) : null;
    const accountReady = Boolean(merchant?.recovery_pin_hash);

    // Gerbang 2: akun terkunci ditolak sebelum bcrypt; akun tak dikenal tetap dibandingkan dummy.
    if (accountReady) {
      const lock = evaluatePinLock(merchant.pin_locked_until);
      if (lock.locked) {
        logAuthEvent({ event: 'pin_locked_block', outcome: 'failure', userId: merchant.id, ip, userAgent });
        return fail(AUTH_MESSAGES.throttled(lock.retryAfterSeconds), 429, lock.retryAfterSeconds);
      }
    }
    const pinMatches = await bcrypt.compare(pin, merchant?.recovery_pin_hash || DUMMY_PIN_HASH);

    if (!accountReady) {
      logAuthEvent({ event: `${scope}_unknown_account`, outcome: 'failure', ip, userAgent });
      return fail(AUTH_MESSAGES.pinMismatch(MAX_PIN_ATTEMPTS - 1), 401);
    }

    if (!pinMatches) {
      const failure = await registerPinFailure(admin, merchant, MAX_PIN_ATTEMPTS, PIN_LOCK_SECONDS);
      logAuthEvent({
        event: `${scope}_pin_mismatch`,
        outcome: 'failure',
        userId: merchant.id,
        ip,
        userAgent,
        detail: `attempts=${failure.attempts}`,
      });
      if (failure.locked) return fail(AUTH_MESSAGES.throttled(PIN_LOCK_SECONDS), 429, PIN_LOCK_SECONDS);
      return fail(AUTH_MESSAGES.pinMismatch(MAX_PIN_ATTEMPTS - failure.attempts), 401);
    }

    if (mode === 'update') {
      await updateUserPassword(admin, user.id, password);
      logAuthEvent({ event: 'password_reset_with_pin', outcome: 'success', userId: user.id, ip, userAgent });
    } else {
      logAuthEvent({ event: 'pin_verified', outcome: 'success', userId: user.id, ip, userAgent });
    }

    await clearPinFailures(admin, merchant.id);
    await clearThrottle(admin, scope, ip, email);
    return NextResponse.json({ success: true, data: { verified: true }, error: null });
  } catch (error) {
    return handleUnexpected(error, { scope, ip, userAgent });
  }
}
