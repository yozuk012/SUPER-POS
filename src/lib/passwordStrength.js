// src/lib/passwordStrength.js
import { PASSWORD_MIN_LENGTH } from '@/lib/authValidation';

/**
 * Fungsi: menghitung indikator kekuatan password untuk ditampilkan di form.
 * Murni tampilan — keputusan boleh/tidaknya password tetap di `getNewPasswordError`.
 */
export const getPasswordStrength = (password) => {
  if (!password) return { score: 0, label: '', color: 'gray', suggestions: [] };

  let score = 0;
  const suggestions = [];

  if (password.length >= PASSWORD_MIN_LENGTH) score += 1;
  else suggestions.push(`Minimal ${PASSWORD_MIN_LENGTH} karakter`);

  if (password.length >= 12) score += 1;
  else if (password.length >= PASSWORD_MIN_LENGTH) suggestions.push('Lebih baik 12 karakter atau lebih');

  if (/[A-Z]/.test(password)) score += 1;
  else suggestions.push('Tambahkan huruf besar (A-Z)');

  if (/[a-z]/.test(password)) score += 1;
  else suggestions.push('Tambahkan huruf kecil (a-z)');

  if (/[0-9]/.test(password)) score += 1;
  else suggestions.push('Tambahkan angka (0-9)');

  if (/[^A-Za-z0-9]/.test(password)) score += 1;
  else suggestions.push('Tambahkan simbol (!@#$%^&*)');

  const [label, color] = score <= 2 ? ['Lemah', 'red'] : score <= 4 ? ['Sedang', 'yellow'] : ['Kuat', 'green'];
  return { score, label, color, suggestions };
};
