// src/app/api/auth/login/route.js
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { AUTH_MESSAGES, getAuthDatabaseSchema, readClientIp } from '@/lib/authThrottle';
import { logAuthEvent, readUserAgent } from '@/lib/authLog';
import { getEmailError } from '@/lib/authValidation';
import { consumeThrottleAttempt, clearThrottle, AuthThrottleError } from '@/services/auth/throttle';

/**
 * Login lewat server agar percobaan berulang bisa dibatasi per IP + email
 * (BACKEND.md §5.4). Tanpa route ini, `signInWithPassword` dipanggil langsung
 * dari browser sehingga aplikasi tidak punya titik untuk menolak brute force.
 *
 * Token tetap diterbitkan Supabase; route hanya meneruskannya ke klien yang
 * kemudian memanggil `supabase.auth.setSession`.
 */

// Fungsi: klien anon untuk verifikasi kredensial (bukan service role).
const createAuthClient = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

// Fungsi: klien service-role untuk limiter pada schema aktif aplikasi.
const createThrottleClient = () => {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: getAuthDatabaseSchema() }, auth: { autoRefreshToken: false, persistSession: false } }
  );
};

// Fungsi: membalas error dengan kontrak JSON seragam.
const fail = (message, status, retryAfterSeconds) => {
  const headers = retryAfterSeconds ? { 'Retry-After': String(Math.max(1, retryAfterSeconds)) } : undefined;
  return NextResponse.json({ success: false, data: null, error: message }, { status, headers });
};

// Fungsi: membaca body JSON dengan aman.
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

  const body = await readBody(request);
  if (!body) return fail(AUTH_MESSAGES.invalidBody, 400);

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (getEmailError(email) || !password) return fail(AUTH_MESSAGES.invalidPayload, 400);
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return fail(AUTH_MESSAGES.notConfigured, 503);

  try {
    const throttleClient = createThrottleClient();
    const authClient = createAuthClient();
    await consumeThrottleAttempt(throttleClient, 'login', ip, email);

    const { data, error } = await authClient.auth.signInWithPassword({ email, password });

    if (error || !data?.session) {
      logAuthEvent({
        event: 'login_failed',
        outcome: 'failure',
        ip,
        userAgent,
        detail: 'kredensial salah',
      });
      // Pesan generik: email tidak terdaftar dan password salah tidak dibedakan.
      return fail('Email atau password yang Anda masukkan salah.', 401);
    }

    await clearThrottle(throttleClient, 'login', ip, email);
    logAuthEvent({ event: 'login_success', outcome: 'success', userId: data.user?.id, ip, userAgent });

    return NextResponse.json({
      success: true,
      data: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        user: { id: data.user?.id, email: data.user?.email },
      },
      error: null,
    });
  } catch (error) {
    if (error instanceof AuthThrottleError) {
      logAuthEvent({ event: 'throttled', outcome: 'failure', ip, userAgent, detail: 'login' });
      return fail(error.message, 429, error.retryAfterSeconds);
    }
    console.error(JSON.stringify({
      level: 'error',
      scope: 'auth',
      event: 'login_unhandled',
      message: error?.message || 'unknown',
    }));
    return fail(AUTH_MESSAGES.serverError, 500);
  }
}
