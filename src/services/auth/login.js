// src/services/auth/login.js
import { supabase } from '@/lib/supabase';

/**
 * Login melalui route server `/api/auth/login`.
 *
 * Route tersebut yang menegakkan pembatasan percobaan (IP + email). Setelah
 * kredensial valid, token Supabase dipasang ke sesi browser lewat `setSession`
 * supaya `AuthProvider` tetap bekerja seperti sebelumnya.
 */
export async function loginAccount(credentials) {
  let response;
  try {
    response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: credentials.email, password: credentials.password }),
    });
  } catch {
    throw new Error('Tidak dapat menghubungi server. Periksa koneksi Anda lalu coba lagi.');
  }

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || 'Email atau password yang Anda masukkan salah.');
  }

  const session = result.data || {};
  const { data, error } = await supabase.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  });
  if (error) throw new Error('Sesi login gagal disimpan. Silakan coba lagi.');

  return { user: data?.user || session.user || null };
}
