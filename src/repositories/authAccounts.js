// src/repositories/authAccounts.js

/**
 * Akses data akun untuk alur reset PIN/password.
 * Semua fungsi menerima klien Supabase service-role dari pemanggil (route API)
 * agar modul ini tidak menyimpan kredensial sendiri.
 */

const USERS_PER_PAGE = 1000;
const MAX_USER_PAGES = 10;

// Fungsi: mencari user Auth berdasarkan email pada SEMUA halaman listUsers,
// bukan hanya halaman pertama (akun ke-1001+ tetap ditemukan).
export const findAuthUserByEmail = async (client, email) => {
  const target = (email || '').trim().toLowerCase();
  if (!target) return null;

  for (let page = 1; page <= MAX_USER_PAGES; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: USERS_PER_PAGE });
    if (error) throw error;
    const users = data?.users || [];
    const found = users.find((user) => user.email?.toLowerCase() === target);
    if (found) return found;
    if (users.length < USERS_PER_PAGE) return null;
  }
  return null;
};

// Fungsi: mengambil kolom keamanan PIN milik satu merchant.
export const getMerchantPinState = async (client, userId) => {
  const { data, error } = await client
    .from('merchants')
    .select('id, full_name, recovery_pin_hash, pin_attempts, pin_locked_until')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
};

/**
 * Fungsi: mencatat satu kegagalan PIN secara ATOMIK lewat RPC `bump_pin_attempt`.
 * Sebelumnya pola baca-hitung-tulis membuat lockout bisa dilewati dengan request
 * paralel. Bila migrasi belum dijalankan, fungsi jatuh ke pembaruan biasa dan
 * mencatat peringatan agar terlihat di log.
 */
export const registerPinFailure = async (client, merchant, maxAttempts, lockSeconds) => {
  const { data, error } = await client.rpc('bump_pin_attempt', {
    p_merchant_id: merchant.id,
    p_max: maxAttempts,
    p_lock_seconds: lockSeconds,
  });

  if (!error) {
    const row = Array.isArray(data) ? data[0] : data;
    const attempts = Number(row?.attempts) || 0;
    return { attempts, locked: attempts >= maxAttempts, lockedUntil: row?.locked_until || null, atomic: true };
  }

  const attempts = (Number(merchant.pin_attempts) || 0) + 1;
  const locked = attempts >= maxAttempts;
  const lockedUntil = locked ? new Date(Date.now() + lockSeconds * 1000).toISOString() : merchant.pin_locked_until || null;
  const fallback = await client
    .from('merchants')
    .update({ pin_attempts: attempts, pin_locked_until: lockedUntil })
    .eq('id', merchant.id);
  if (fallback.error) throw fallback.error;

  console.error(JSON.stringify({
    level: 'error',
    scope: 'auth',
    event: 'bump_pin_attempt_unavailable',
    message: error.message,
    hint: 'Jalankan src/blueprint/auth-guard.sql agar hitungan PIN atomik.',
  }));
  return { attempts, locked, lockedUntil, atomic: false };
};

// Fungsi: mengosongkan hitungan gagal PIN setelah verifikasi berhasil.
export const clearPinFailures = async (client, userId) => {
  const { error } = await client
    .from('merchants')
    .update({ pin_attempts: 0, pin_locked_until: null })
    .eq('id', userId);
  if (error) throw error;
};

// Fungsi: menyimpan PIN pemulihan baru (sudah di-hash) dan mengosongkan lockout.
export const saveRecoveryPin = async (client, userId, pinHash) => {
  const { error } = await client
    .from('merchants')
    .update({ recovery_pin_hash: pinHash, pin_attempts: 0, pin_locked_until: null })
    .eq('id', userId);
  if (error) throw error;
};

// Fungsi: mengganti password user Auth lewat service role.
export const updateUserPassword = async (client, userId, password) => {
  const { error } = await client.auth.admin.updateUserById(userId, { password });
  if (error) throw error;
};
