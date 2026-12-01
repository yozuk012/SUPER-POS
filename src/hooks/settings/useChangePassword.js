// src/hooks/settings/useChangePassword.js
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/auth/useAuth';
import { getNewPasswordError } from '@/lib/authValidation';
import { getPasswordStrength } from '@/lib/passwordStrength';
import { loginAccount } from '@/services/auth/login';

/**
 * Ganti password dari halaman pengaturan.
 *
 * Verifikasi password lama memakai `loginAccount` (route server) sehingga
 * percobaan menebak password di form ini ikut dibatasi rate limit yang sama
 * dengan halaman login — bukan jalan pintas tanpa proteksi.
 */
export function useChangePassword() {
  const { user, logout } = useAuth();
  const router = useRouter();

  const [formData, setFormData] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [successMessage, setSuccessMessage] = useState('');
  const [requireRelogin, setRequireRelogin] = useState(false);

  const passwordStrength = getPasswordStrength(formData.newPassword);

  // Fungsi: memperbarui isian form dan membersihkan pesan lama.
  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    setError(null);
    setSuccessMessage('');
  };

  // Fungsi: mengosongkan form setelah berhasil.
  const resetForm = () => {
    setFormData({ currentPassword: '', newPassword: '', confirmPassword: '' });
    setError(null);
    setSuccessMessage('');
  };

  // Fungsi: aturan password baru dipakai bersama dengan halaman registrasi & lupa password.
  const validateForm = () => {
    if (!formData.currentPassword.trim()) return 'Password saat ini wajib diisi.';
    const newPasswordError = getNewPasswordError(formData.newPassword);
    if (newPasswordError) return `${newPasswordError}.`;
    if (formData.newPassword !== formData.confirmPassword) return 'Konfirmasi password tidak cocok.';
    if (formData.currentPassword === formData.newPassword) {
      return 'Password baru tidak boleh sama dengan password lama.';
    }
    return null;
  };

  // Fungsi: menyimpan password baru lalu logout agar sesi lama tidak dipakai ulang.
  const handleSubmit = async (e) => {
    e?.preventDefault();

    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }
    if (!user?.email) {
      setError('User tidak ditemukan. Silakan login ulang.');
      return;
    }

    setIsSubmitting(true);
    setError(null);
    setSuccessMessage('');

    try {
      // Step 1: verifikasi password lama lewat route login (dibatasi rate limit).
      try {
        await loginAccount({ email: user.email, password: formData.currentPassword });
      } catch {
        throw new Error('Password saat ini salah atau terlalu banyak percobaan. Silakan periksa kembali.');
      }

      // Step 2: simpan password baru pada sesi yang sudah terverifikasi.
      const { error: updateError } = await supabase.auth.updateUser({ password: formData.newPassword });
      if (updateError) throw new Error('Gagal mengubah password. Silakan coba lagi.');

      setSuccessMessage(
        '🎉 Password berhasil diubah!\n\n' +
        'Anda akan otomatis logout untuk keamanan.\n' +
        'Silakan login kembali menggunakan password baru Anda.'
      );
      setRequireRelogin(true);
      resetForm();

      setTimeout(async () => {
        try {
          await logout();
        } catch {
          router.replace('/auth/login');
        }
      }, 2500);
    } catch (err) {
      setError(err.message || 'Terjadi kesalahan saat mengubah password.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Fungsi: mengarahkan pengguna yang lupa password lama ke alur PIN pemulihan.
  const handleForgotCurrentPassword = () => {
    const confirmed = window.confirm(
      '⚠️ PERHATIAN!\n\n' +
      'Jika Anda tidak ingat password lama, Anda akan diarahkan ke halaman Lupa Password.\n' +
      'Anda perlu memasukkan PIN Pemulihan 6 digit yang telah dibuat saat registrasi.\n\n' +
      'Lanjutkan?'
    );
    if (confirmed) router.push('/auth/forgot-password');
  };

  return {
    formData,
    isSubmitting,
    error,
    successMessage,
    requireRelogin,
    passwordStrength,
    handleChange,
    handleSubmit,
    resetForm,
    handleForgotCurrentPassword,
  };
}

export default useChangePassword;
