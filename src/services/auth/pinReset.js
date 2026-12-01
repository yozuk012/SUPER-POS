// src/services/auth/pinReset.js
import { supabase } from '@/lib/supabase';

/**
 * Pemanggilan HTTP untuk alur pemulihan akun.
 *
 * Dipisah dari hook agar komponen tidak memuat detail transport, dan agar
 * identitas `mode: self` selalu diambil dari sesi login (bukan dari input form).
 */

// Fungsi: mengirim permintaan ke route dan mengubah respons menjadi Error berisi pesan server.
const postJson = async (url, payload, token) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });
  } catch {
    throw new Error('Tidak dapat menghubungi server. Periksa koneksi Anda lalu coba lagi.');
  }

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || 'Permintaan tidak dapat diproses. Silakan coba lagi.');
  }
  return result.data || {};
};

// Fungsi: mengambil access token sesi aktif (kosong bila pengguna belum login).
const readAccessToken = async () => {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session?.access_token || '';
};

// Fungsi: verifikasi PIN pemulihan pada langkah pertama halaman lupa password.
export const verifyRecoveryPin = ({ email, pin }) => (
  postJson('/api/reset-password-with-pin', { mode: 'verify', email, pin })
);

// Fungsi: menyimpan password baru setelah PIN terverifikasi (PIN dikirim ulang ke server).
export const updatePasswordWithPin = ({ email, pin, password }) => (
  postJson('/api/reset-password-with-pin', { mode: 'update', email, pin, password })
);

// Fungsi: mengganti PIN pemulihan milik sendiri; server mencocokkan token dengan akun.
export const requestSelfPinReset = async ({ pin, confirmPin }) => {
  const token = await readAccessToken();
  if (!token) {
    throw new Error('Anda harus login di perangkat ini untuk mengganti PIN. Silakan hubungi CS via WhatsApp.');
  }
  return postJson('/api/reset-recovery-pin', { mode: 'self', pin, confirmPin }, token);
};

// Fungsi: reset PIN oleh developer/CS memakai kode rahasia server.
export const requestSupportPinReset = ({ code, email, fullName, pin, confirmPin }) => (
  postJson('/api/reset-recovery-pin', { mode: 'support', code, email, fullName, pin, confirmPin })
);
