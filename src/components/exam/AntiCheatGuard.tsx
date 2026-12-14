import React from 'react';
import { AlertTriangle, Lock, Maximize2, ShieldAlert } from 'lucide-react';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';

interface AntiCheatGuardProps {
  strikes: number;
  isLocked: boolean;
  isFullscreen: boolean;
  warningModalOpen: boolean;
  lastViolationMessage: string;
  shortcutToast: string | null;
  onEnterFullscreen: () => void;
  onDismissWarning: () => void;
  onExitToLogin: () => void;
}

export const AntiCheatGuard: React.FC<AntiCheatGuardProps> = ({
  strikes,
  isLocked,
  isFullscreen,
  warningModalOpen,
  lastViolationMessage,
  shortcutToast,
  onEnterFullscreen,
  onDismissWarning,
  onExitToLogin,
}) => {
  return (
    <>
      {!isFullscreen && !isLocked && !warningModalOpen && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-amber-900">
            <Maximize2 className="h-4 w-4 text-amber-700 shrink-0" />
            <span>
              Mode Layar Penuh wajib aktif selama ujian untuk menjaga integritas pengawasan.
            </span>
          </div>
          <Button size="sm" variant="warning" onClick={onEnterFullscreen}>
            <Maximize2 className="h-3.5 w-3.5" />
            Aktifkan Layar Penuh
          </Button>
        </div>
      )}

      {shortcutToast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 rounded-lg border border-red-300 bg-red-700 px-4 py-2 text-xs font-semibold text-white shadow-lg"
        >
          {shortcutToast}
        </div>
      )}

      {/* Strike 1 & 2 Warning Modal */}
      <Modal
        open={warningModalOpen && !isLocked}
        title="Peringatan Pelanggaran Sistem Ujian"
        preventClose
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4">
            <ShieldAlert className="h-6 w-6 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-red-900">
                Pelanggaran Tercatat: Strike {strikes} dari 3
              </p>
              <p className="text-sm text-red-800">{lastViolationMessage}</p>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-1">
            <p className="font-semibold text-slate-900">Aturan Pengawasan 3-Strike:</p>
            <p>
              Kejadian ini otomatis dikirim ke dasbor Proktor. Jika mencapai{' '}
              <strong>3 pelanggaran</strong>, sesi ujian Anda akan{' '}
              <strong>dikunci otomatis</strong> dan hanya dapat dibuka kembali oleh Proktor.
            </p>
          </div>

          <div className="flex justify-end pt-2">
            <Button variant="danger" onClick={onDismissWarning}>
              <Maximize2 className="h-4 w-4" />
              Kembali ke Layar Penuh &amp; Lanjutkan
            </Button>
          </div>
        </div>
      </Modal>

      {/* Strike 3 Full Lockout Overlay */}
      {isLocked && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-6 backdrop-blur-xs"
          role="alertdialog"
          aria-modal="true"
        >
          <div className="max-w-md w-full rounded-xl border border-red-300 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-red-700">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-red-100 shrink-0">
                <Lock className="h-5 w-5 text-red-700" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-950">Ujian Terkunci Pelanggaran</h2>
                <p className="text-xs font-semibold text-red-700">
                  Batas Maksimal Tercapai (3 / 3 Strike)
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-900 flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
              <span>
                {lastViolationMessage ||
                  'Sistem mendeteksi aktivitas keluar dari halaman ujian sebanyak 3 kali.'}
              </span>
            </div>

            <p className="text-sm text-slate-600 leading-relaxed">
              Jawaban Anda sebelumnya tetap tersimpan aman. Silakan lapor kepada{' '}
              <strong>Proktor / Pengawas Ruangan</strong> untuk membuka kunci ujian Anda. Halaman
              ini akan otomatis terbuka begitu Proktor mengizinkan.
            </p>

            <div className="flex justify-end pt-2">
              <Button variant="secondary" onClick={onExitToLogin}>
                Kembali ke Halaman Login
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
