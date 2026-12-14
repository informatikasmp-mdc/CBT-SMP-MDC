import React, { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, KeyRound, Lock, AlertTriangle } from 'lucide-react';
import {
  changeAdminPassword,
  resetAdminPasswordWithGoogleAdmin,
} from '../../lib/adminAuth';
import { Button } from '../common/Button';

interface AdminPasswordPanelProps {
  recoveredViaGoogle?: boolean;
  onPasswordUpdated?: () => void;
}

export const AdminPasswordPanel: React.FC<AdminPasswordPanelProps> = ({
  recoveredViaGoogle = false,
  onPasswordUpdated,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (newPassword.trim().length < 6) {
      setFeedback({ type: 'error', text: 'Password Admin baru minimal 6 karakter.' });
      return;
    }
    if (newPassword.trim() !== confirmPassword.trim()) {
      setFeedback({ type: 'error', text: 'Konfirmasi password baru tidak cocok.' });
      return;
    }

    setSaving(true);
    try {
      if (recoveredViaGoogle) {
        await resetAdminPasswordWithGoogleAdmin(newPassword);
      } else {
        await changeAdminPassword({
          currentPassword,
          newPassword,
        });
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setFeedback({
        type: 'success',
        text: 'Password Admin berhasil diperbarui dan langsung aktif untuk login berikutnya.',
      });
      onPasswordUpdated?.();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memperbarui password admin.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-xl space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-[#1e4e8c]/10 p-2.5 text-[#1e4e8c]">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-950">Ganti Password Admin</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Password ini digunakan oleh Guru &amp; Proktor untuk masuk ke Panel Admin pada
              halaman login utama.
            </p>
          </div>
        </div>

        {recoveredViaGoogle && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-[#1a365d]">
            Akun Google Admin terverifikasi. Silakan langsung buat password admin baru di bawah ini.
          </div>
        )}

        {feedback && (
          <div
            className={`rounded-lg border px-4 py-3 text-xs font-medium flex items-start gap-2.5 ${
              feedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-700" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {!recoveredViaGoogle && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Password Admin Saat Ini
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Masukkan password saat ini"
                  className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-10 py-2 text-sm text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => setShowPasswords((p) => !p)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showPasswords ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Password Admin Baru (min. 6 karakter)
            </label>
            <div className="relative">
              <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showPasswords ? 'text' : 'password'}
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Masukkan password baru"
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-10 py-2 text-sm text-slate-900"
              />
              {recoveredViaGoogle && (
                <button
                  type="button"
                  onClick={() => setShowPasswords((p) => !p)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showPasswords ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Konfirmasi Password Baru
            </label>
            <input
              type={showPasswords ? 'text' : 'password'}
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Ulangi password baru"
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900"
            />
          </div>

          <Button type="submit" variant="primary" size="md" disabled={saving}>
            <CheckCircle2 className="h-4 w-4" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Password Baru'}</span>
          </Button>
        </form>
      </div>
    </div>
  );
};
