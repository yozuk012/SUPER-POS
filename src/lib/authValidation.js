// src/lib/authValidation.js

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PHONE_REGEX = /^[0-9+\-\s()]{8,16}$/;
const SAFE_TEXT_REGEX = /^[^<>]*$/;
const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_LENGTH = 256;

// Password BARU wajib minimal 8 karakter (BACKEND.md §5.1) dan tidak boleh ada
// di daftar password yang paling sering dipakai saat credential stuffing.
// `getPasswordError` sengaja tidak memakai aturan ini agar akun lama yang
// password-nya pendek tetap bisa login.
export const PASSWORD_MIN_LENGTH = 8;
const WEAK_PASSWORDS = new Set([
  'password', 'password1', 'password12', 'password123', 'password1234',
  '12345678', '123456789', '1234567890', 'qwerty123', 'qwertyuiop',
  'admin123', 'admin1234', 'iloveyou', 'letmein123', 'welcome123',
  'superpos', 'superpos123', 'rahasia123', 'namasaya',
]);

// PIN pemulihan 6 digit yang mudah ditebak. Dipakai form dan endpoint reset.
export const WEAK_PINS = new Set([
  '123456', '654321', '111111', '000000', '121212', '696969', '112233', '123123',
]);

export const getSafeTextError = (value, label) => {
  const trimmedValue = value.trim();
  if (!trimmedValue) return null;
  if (trimmedValue.length > MAX_NAME_LENGTH) {
    return `${label} maksimal ${MAX_NAME_LENGTH} karakter`;
  }
  if (!SAFE_TEXT_REGEX.test(trimmedValue) || CONTROL_CHAR_REGEX.test(trimmedValue)) {
    return `${label} mengandung karakter yang tidak diizinkan`;
  }
  return null;
};

export const getEmailError = (value) => {
  const email = value.trim();
  if (!email) return 'Email wajib diisi';
  if (email.length > MAX_EMAIL_LENGTH) return `Email maksimal ${MAX_EMAIL_LENGTH} karakter`;
  if (!EMAIL_REGEX.test(email) || CONTROL_CHAR_REGEX.test(email)) {
    return 'Format email tidak valid (contoh: nama@domain.com)';
  }
  return null;
};

export const getPasswordError = (value) => {
  if (!value) return 'Password wajib diisi';
  if (value.length > MAX_PASSWORD_LENGTH) {
    return `Password maksimal ${MAX_PASSWORD_LENGTH} karakter`;
  }
  if (CONTROL_CHAR_REGEX.test(value)) return 'Password mengandung karakter yang tidak diizinkan';
  return null;
};

// Fungsi: memvalidasi password yang BARU dibuat (registrasi, lupa password,
// ganti password). Aturan ini dipakai bersama oleh form dan endpoint server.
export const getNewPasswordError = (value) => {
  const password = typeof value === 'string' ? value : '';
  if (!password) return 'Password baru wajib diisi';
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password minimal ${PASSWORD_MIN_LENGTH} karakter`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password maksimal ${MAX_PASSWORD_LENGTH} karakter`;
  }
  if (CONTROL_CHAR_REGEX.test(password)) return 'Password mengandung karakter yang tidak diizinkan';
  if (WEAK_PASSWORDS.has(password.toLowerCase())) {
    return 'Password terlalu mudah ditebak. Gunakan kombinasi yang lebih kuat.';
  }
  return null;
};

// Fungsi: memvalidasi PIN pemulihan 6 digit beserta konfirmasinya.
export const getRecoveryPinError = (pin, confirmPin) => {
  const value = typeof pin === 'string' ? pin : '';
  if (!/^\d{6}$/.test(value)) return 'PIN harus 6 digit angka';
  if (confirmPin !== undefined && value !== confirmPin) return 'Konfirmasi PIN tidak cocok';
  if (WEAK_PINS.has(value)) {
    return 'PIN terlalu mudah ditebak. Gunakan kombinasi angka yang lebih aman.';
  }
  return null;
};

