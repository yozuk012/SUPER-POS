// src/hooks/auth/useRegisterForm.js
'use client';

import { useState, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { markOnboardingCompleted } from '@/lib/onboarding';
import {
  PHONE_REGEX,
  getEmailError,
  getNewPasswordError,
  getRecoveryPinError,
  getSafeTextError,
} from '@/lib/authValidation';
import { registerAccount, removeMainStoreSuffix } from '@/services/auth/registration';
import { useAuth } from './useAuth';

// Fungsi: membatasi input PIN menjadi 6 digit angka.
const onlyDigits = (value) => value.replace(/\D/g, '').slice(0, 6);

/**
 * Dua tahap registrasi: (1) validasi data akun, (2) pembuatan PIN pemulihan.
 * Akun baru hanya dibuat pada tahap 2 agar data setengah jadi tidak tersimpan.
 */
export function useRegisterForm() {
  const router = useRouter();
  const { refreshMerchant } = useAuth();
  const [registerStep, setRegisterStep] = useState('form');

  const [regFormData, setRegFormData] = useState({
    fullName: '', email: '', phone: '', storeName: '', password: '', confirmPassword: '',
  });
  const [regLogoFile, setRegLogoFile] = useState(null);
  const [regLogoPreview, setRegLogoPreview] = useState(null);
  const [regError, setRegError] = useState(null);

  const [pinData, setPinData] = useState({ pin: '', confirmPin: '' });
  const [pinError, setPinError] = useState(null);
  const [isSettingPin, setIsSettingPin] = useState(false);

  // Fungsi: error per field yang dihitung ulang setiap kali isian berubah.
  const regFieldErrors = useMemo(() => {
    const errors = {};
    const fullNameError = getSafeTextError(regFormData.fullName, 'Nama lengkap');
    const storeNameError = getSafeTextError(regFormData.storeName, 'Nama toko');
    if (fullNameError) errors.fullName = fullNameError;
    if (storeNameError) errors.storeName = storeNameError;

    if (regFormData.email) {
      const emailError = getEmailError(regFormData.email);
      if (emailError) errors.email = emailError;
    }
    if (regFormData.phone && !PHONE_REGEX.test(regFormData.phone.trim())) {
      errors.phone = 'Format nomor telepon tidak valid (8-16 digit angka)';
    }
    if (regFormData.password) {
      const passwordError = getNewPasswordError(regFormData.password);
      if (passwordError) errors.password = passwordError;
    }
    if (regFormData.confirmPassword && regFormData.password !== regFormData.confirmPassword) {
      errors.confirmPassword = 'Konfirmasi password tidak cocok';
    }
    return errors;
  }, [regFormData]);

  const hasFieldErrors = Object.keys(regFieldErrors).length > 0;

  // Fungsi: memperbarui isian form dan membersihkan pesan error lama.
  const handleRegChange = useCallback((e) => {
    const { name, value } = e.target;
    setRegFormData((prev) => ({ ...prev, [name]: value }));
    setRegError(null);
  }, []);

  // Fungsi: memvalidasi logo (maksimal 2MB dan harus berupa gambar).
  const handleRegFileChange = useCallback((e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { setRegError('Ukuran logo maksimal 2MB'); return; }
    if (!file.type.startsWith('image/')) { setRegError('File harus berupa gambar (JPG, PNG, dll)'); return; }
    setRegLogoFile(file);
    setRegLogoPreview(URL.createObjectURL(file));
    setRegError(null);
  }, []);

  // Fungsi: memperbarui isian PIN dan mengosongkan error.
  const handlePinChange = useCallback((e) => {
    const { name, value } = e.target;
    setPinData((prev) => ({ ...prev, [name]: onlyDigits(value) }));
    setPinError(null);
  }, []);

  // Fungsi: tahap 1 — memastikan seluruh data akun valid sebelum lanjut ke PIN.
  const submitRegister = useCallback((e) => {
    e?.preventDefault();
    setRegError(null);

    const firstError = Object.values(regFieldErrors)[0];
    if (firstError) {
      setRegError(firstError);
      return;
    }

    try {
      if (!regFormData.fullName.trim()) throw new Error('Nama lengkap wajib diisi');
      if (!regFormData.email.trim()) throw new Error('Email wajib diisi');
      if (!regFormData.phone.trim()) throw new Error('Nomor telepon wajib diisi');
      if (!regFormData.storeName.trim()) throw new Error('Nama toko wajib diisi');
      if (!regFormData.password) throw new Error('Password wajib diisi');
      if (!regFormData.confirmPassword) throw new Error('Konfirmasi password wajib diisi');

      const emailError = getEmailError(regFormData.email);
      if (emailError) throw new Error(emailError);
      if (!PHONE_REGEX.test(regFormData.phone.trim())) {
        throw new Error('Format nomor telepon tidak valid (8-16 digit angka)');
      }
      const passwordError = getNewPasswordError(regFormData.password);
      if (passwordError) throw new Error(passwordError);
      if (regFormData.password !== regFormData.confirmPassword) {
        throw new Error('Konfirmasi password tidak cocok');
      }
      if (!removeMainStoreSuffix(regFormData.storeName)) throw new Error('Nama toko wajib diisi');

      setRegisterStep('pin-setup');
    } catch (err) {
      setRegError(err.message);
    }
  }, [regFormData, regFieldErrors]);

  // Fungsi: tahap 2 — validasi PIN lalu buat akun, profil merchant, dan cabang utama.
  const submitRecoveryPin = useCallback(async (e) => {
    e?.preventDefault();
    if (registerStep !== 'pin-setup' || isSettingPin) return;
    setPinError(null);
    setIsSettingPin(true);

    try {
      const pinValidationError = getRecoveryPinError(pinData.pin, pinData.confirmPin);
      if (pinValidationError) throw new Error(pinValidationError);

      await registerAccount(regFormData, regLogoFile, pinData.pin);
      await refreshMerchant();

      setRegFormData({ fullName: '', email: '', phone: '', storeName: '', password: '', confirmPassword: '' });
      setRegLogoFile(null);
      setRegLogoPreview(null);
      setRegisterStep('form');
      setPinData({ pin: '', confirmPin: '' });

      alert('🎉 Registrasi berhasil!\n\nPIN Pemulihan telah disimpan.\nSilakan login dengan email dan password Anda.\n\n📌 PENTING: Simpan PIN Anda di tempat aman!');

      markOnboardingCompleted();
      router.push('/auth/login');
    } catch (err) {
      setPinError(err.message);
    } finally {
      setIsSettingPin(false);
    }
  }, [registerStep, isSettingPin, pinData, regFormData, regLogoFile, router, refreshMerchant]);

  // Fungsi: kembali ke tahap 1 tanpa menyimpan apa pun.
  const backToRegisterForm = useCallback(() => {
    if (isSettingPin) return;
    setRegisterStep('form');
    setPinData({ pin: '', confirmPin: '' });
    setPinError(null);
  }, [isSettingPin]);

  return {
    step: registerStep,
    formData: regFormData,
    logoFile: regLogoFile,
    logoPreview: regLogoPreview,
    error: regError,
    fieldErrors: regFieldErrors,
    hasFieldErrors,
    handleChange: handleRegChange,
    handleFileChange: handleRegFileChange,
    handleSubmit: submitRegister,
    pinSetup: {
      pinData,
      error: pinError,
      isSubmitting: isSettingPin,
      handleChange: handlePinChange,
      handleSubmit: submitRecoveryPin,
      handleBack: backToRegisterForm,
    },
  };
}
