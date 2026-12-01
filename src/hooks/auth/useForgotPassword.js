// src/hooks/auth/useForgotPassword.js
'use client';

import { useState } from 'react';
import { getNewPasswordError, getRecoveryPinError } from '@/lib/authValidation';
import { getPasswordStrength } from '@/lib/passwordStrength';
import {
  requestSelfPinReset,
  requestSupportPinReset,
  updatePasswordWithPin,
  verifyRecoveryPin,
} from '@/services/auth/pinReset';

// Fungsi: membatasi input PIN menjadi 6 digit angka.
const onlyDigits = (value) => value.replace(/\D/g, '').slice(0, 6);

/**
 * State dan aksi halaman lupa password.
 *
 * Semua pemanggilan jaringan berada di `services/auth/pinReset.js`; hook hanya
 * mengatur status form, loading, dan pesan error. Reset PIN mandiri kini
 * memerlukan sesi login — server yang menentukan akunnya dari token.
 */
export function useForgotPassword() {
  const [step, setStep] = useState('pin');
  const [pin, setPin] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [resetFullName, setResetFullName] = useState('');
  const [resetPin, setResetPin] = useState('');
  const [confirmResetPin, setConfirmResetPin] = useState('');
  const [supportCode, setSupportCode] = useState('');
  const [showPinReset, setShowPinReset] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState(null);
  const [isLoading, setIsLoading] = useState(false);

  const passwordStrength = getPasswordStrength(newPassword);
  const supportResetEnabled = process.env.NEXT_PUBLIC_ENABLE_PIN_SUPPORT_RESET === 'true';

  // Fungsi: membungkus aksi async dengan status loading dan pesan error seragam.
  const runAction = async (action) => {
    setError(null);
    setIsLoading(true);
    try {
      await action();
    } catch (err) {
      setError(err.message || 'Terjadi kesalahan. Silakan coba lagi.');
    } finally {
      setIsLoading(false);
    }
  };

  // Fungsi: mengosongkan error setiap kali pengguna mengetik ulang.
  const handlePinChange = (e) => { setPin(onlyDigits(e.target.value)); setError(null); };
  const handleResetPinChange = (e) => { setResetPin(onlyDigits(e.target.value)); setError(null); };
  const handleConfirmResetPinChange = (e) => { setConfirmResetPin(onlyDigits(e.target.value)); setError(null); };
  const handleResetEmailChange = (e) => { setResetEmail(e.target.value); setError(null); };
  const handleResetFullNameChange = (e) => { setResetFullName(e.target.value); setError(null); };
  const handleSupportCodeChange = (e) => { setSupportCode(e.target.value); setError(null); };

  const handlePasswordChange = (e) => {
    const { name, value } = e.target;
    if (name === 'newPassword') setNewPassword(value);
    else if (name === 'confirmPassword') setConfirmPassword(value);
    setError(null);
  };

  // Fungsi: langkah 1 — verifikasi PIN pemulihan sebelum password boleh diganti.
  const handleVerifyPin = (e) => {
    e?.preventDefault();
    return runAction(async () => {
      if (pin.length !== 6) throw new Error('PIN harus 6 digit angka');
      if (!resetEmail.trim()) throw new Error('Email akun wajib diisi');
      await verifyRecoveryPin({ email: resetEmail.trim(), pin });
      setStep('newPassword');
    });
  };

  // Fungsi: mengganti PIN milik akun yang sedang login di perangkat ini.
  const handleSelfResetPin = (e) => {
    e?.preventDefault();
    return runAction(async () => {
      const pinError = getRecoveryPinError(resetPin, confirmResetPin);
      if (pinError) throw new Error(pinError);
      await requestSelfPinReset({ pin: resetPin, confirmPin: confirmResetPin });
      setResetPin('');
      setConfirmResetPin('');
      setShowPinReset(false);
      alert('✅ PIN pemulihan berhasil diubah. Simpan PIN baru Anda di tempat aman.');
    });
  };

  // Fungsi: reset PIN oleh developer/CS dengan kode rahasia server.
  const handleSupportResetPin = (e) => {
    e?.preventDefault();
    return runAction(async () => {
      if (!supportResetEnabled) throw new Error('Reset PIN oleh developer/CS sedang dinonaktifkan.');
      if (!supportCode.trim()) throw new Error('Kode reset developer/CS wajib diisi');
      if (!resetEmail.trim()) throw new Error('Email akun wajib diisi');
      if (!resetFullName.trim()) throw new Error('Nama lengkap sesuai akun wajib diisi');
      const pinError = getRecoveryPinError(resetPin, confirmResetPin);
      if (pinError) throw new Error(pinError);

      await requestSupportPinReset({
        code: supportCode.trim(),
        email: resetEmail.trim(),
        fullName: resetFullName.trim(),
        pin: resetPin,
        confirmPin: confirmResetPin,
      });
      setResetPin('');
      setConfirmResetPin('');
      setSupportCode('');
      setShowPinReset(false);
      alert('✅ PIN pemulihan berhasil direset oleh developer/CS.');
    });
  };

  // Fungsi: langkah 2 — menyimpan password baru setelah PIN terverifikasi.
  const handleUpdatePassword = (e) => {
    e?.preventDefault();
    return runAction(async () => {
      const passwordError = getNewPasswordError(newPassword);
      if (passwordError) throw new Error(passwordError);
      if (newPassword !== confirmPassword) throw new Error('Konfirmasi password tidak cocok');
      await updatePasswordWithPin({ email: resetEmail.trim(), pin, password: newPassword });
      setStep('success');
    });
  };

  // Fungsi: mengembalikan formulir ke kondisi awal.
  const resetForm = () => {
    setStep('pin');
    setPin('');
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
    setResetEmail('');
    setResetFullName('');
    setResetPin('');
    setConfirmResetPin('');
    setSupportCode('');
    setShowPinReset(false);
  };

  // Fungsi: kembali dari langkah password baru ke langkah PIN.
  const goBackToPin = () => {
    setStep('pin');
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
  };

  return {
    step,
    pin,
    newPassword,
    confirmPassword,
    error,
    isLoading,
    passwordStrength,
    resetEmail,
    resetFullName,
    resetPin,
    confirmResetPin,
    supportCode,
    showPinReset,
    supportResetEnabled,
    setShowPinReset,
    handlePinChange,
    handleResetEmailChange,
    handleResetFullNameChange,
    handleResetPinChange,
    handleConfirmResetPinChange,
    handleSupportCodeChange,
    handleVerifyPin,
    handleSelfResetPin,
    handleSupportResetPin,
    handlePasswordChange,
    handleUpdatePassword,
    resetForm,
    goBackToPin,
  };
}

export default useForgotPassword;
