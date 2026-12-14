import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flag,
  LayoutGrid,
  Send,
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { Modal } from '../components/common/Modal';
import { Timer } from '../components/common/Timer';
import { AntiCheatGuard } from '../components/exam/AntiCheatGuard';
import { NarrativePane } from '../components/exam/NarrativePane';
import { NavigationGrid } from '../components/exam/NavigationGrid';
import { QuestionCard } from '../components/exam/QuestionCard';
import { useAntiCheat } from '../hooks/useAntiCheat';
import { useExamSync } from '../hooks/useExamSync';
import { subscribeMySessionStatus } from '../lib/supabase';
import { FontSizeOption, LocalExamCache } from '../types/database';

interface ExamPageProps {
  initialCache: LocalExamCache;
  initialStrikes: number;
  initiallyLocked: boolean;
  examTitle: string;
  subject: string;
  onExitToLogin: () => void;
}

export const ExamPage: React.FC<ExamPageProps> = ({
  initialCache,
  initialStrikes,
  initiallyLocked,
  examTitle,
  subject,
  onExitToLogin,
}) => {
  const [fontSize, setFontSize] = useState<FontSizeOption>('medium');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmFinishOpen, setConfirmFinishOpen] = useState(false);
  const [finishedSummary, setFinishedSummary] = useState<{
    answeredCount: number;
    totalQuestions: number;
    gradingStatus: 'pending_manual';
  } | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [isLockedRemote, setIsLockedRemote] = useState(initiallyLocked);

  const antiCheat = useAntiCheat({
    enabled: !finishedSummary,
    sessionId: initialCache.sessionId,
    examId: initialCache.examId,
    nisn: initialCache.nisn,
    studentName: initialCache.studentName,
    initialStrikes,
    initiallyLocked,
  });

  const examSync = useExamSync(initialCache, antiCheat.isLocked || isLockedRemote);

  // Real-time proctor unlock listener
  useEffect(() => {
    const unsub = subscribeMySessionStatus(initialCache.sessionId, (session) => {
      if (!session) return;
      const locked = session.status === 'locked_violation';
      setIsLockedRemote(locked);
      antiCheat.syncRemoteState(session.violationCount || 0, locked);
    });
    return () => unsub();
  }, [initialCache.sessionId, antiCheat.syncRemoteState]);

  const currentQuestion =
    examSync.cache.shuffledQuestions[examSync.cache.currentIndex] ||
    examSync.cache.shuffledQuestions[0];

  const currentNarrative = currentQuestion?.narrativeId
    ? examSync.cache.narrativesMap[currentQuestion.narrativeId]
    : undefined;

  const isFlagged = currentQuestion
    ? examSync.cache.flaggedQuestions.includes(currentQuestion.id)
    : false;

  const totalQuestions = examSync.cache.shuffledQuestions.length;
  const isFirst = examSync.cache.currentIndex === 0;
  const isLast = examSync.cache.currentIndex >= totalQuestions - 1;

  const handleFinalizeExam = useCallback(async () => {
    setSubmitError(null);
    try {
      const result = await examSync.submitFinalExam();
      setConfirmFinishOpen(false);
      setFinishedSummary(result);
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen().catch(() => {});
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Gagal mengirim jawaban akhir.');
    }
  }, [examSync]);

  if (finishedSummary) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
        <div className="max-w-lg w-full rounded-2xl border border-slate-200 bg-white p-7 shadow-sm space-y-5 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold text-slate-950">
              Jawaban Ujian Telah Dikirim &amp; Disimpan
            </h1>
            <p className="text-sm text-slate-600">
              {examTitle} · {subject}
            </p>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-left space-y-1.5">
            <p className="text-xs font-bold text-amber-900">
              Menunggu Penilaian Guru
            </p>
            <p className="text-xs text-amber-800 leading-relaxed">
              Hasil ujian belum ditampilkan karena bagian esai uraian harus dinilai oleh guru
              terlebih dahulu. Setelah guru memublikasikan nilai, Anda dapat mengecek hasil dan
              mengunduh PDF pembahasan melalui menu{' '}
              <span className="font-semibold">Lihat Hasil &amp; Cetak PDF</span> di halaman login.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-center justify-around text-xs text-slate-700">
            <div>
              <span className="block text-slate-500">Peserta</span>
              <span className="font-semibold text-slate-900">{initialCache.studentName}</span>
            </div>
            <div>
              <span className="block text-slate-500">NISN</span>
              <span className="font-semibold font-mono-tabular text-slate-900">
                {initialCache.nisn}
              </span>
            </div>
            <div>
              <span className="block text-slate-500">Soal Terjawab</span>
              <span className="font-semibold font-mono-tabular text-slate-900">
                {finishedSummary.answeredCount} / {finishedSummary.totalQuestions}
              </span>
            </div>
          </div>

          <Button variant="primary" size="lg" className="w-full" onClick={onExitToLogin}>
            Kembali ke Halaman Login
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-slate-100 cbt-protected overflow-hidden">
      {/* ANBK Top Exam Header */}
      <header className="shrink-0 border-b border-slate-200 bg-white px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/assets/aistudio/index_bb99a570.png"
            alt="Logo CBT - MDC"
            className="h-9 w-auto max-w-[72px] object-contain shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-sm font-bold text-slate-950 truncate">
              CBT - MDC · {subject}
            </h1>
            <p className="text-xs text-slate-600 truncate">
              {initialCache.studentName} · NISN{' '}
              <span className="font-mono-tabular">{initialCache.nisn}</span> ·{' '}
              {initialCache.className}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {/* Font Size Controls */}
          <div
            className="hidden sm:flex items-center gap-1 rounded-lg bg-slate-100 p-1"
            role="group"
            aria-label="Ukuran teks soal"
          >
            {(
              [
                { id: 'small' as const, label: 'Kecil' },
                { id: 'medium' as const, label: 'Sedang' },
                { id: 'large' as const, label: 'Besar' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFontSize(opt.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  fontSize === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <span className="hidden md:inline text-xs text-slate-500">
            {examSync.syncStatus === 'syncing'
              ? 'Menyimpan...'
              : examSync.syncStatus === 'offline_queued'
              ? 'Tersimpan lokal (Offline)'
              : 'Tersimpan aman'}
          </span>

          <Timer
            startedAtMs={examSync.cache.startedAtMs}
            durationMinutes={examSync.cache.durationMinutes}
            paused={antiCheat.isLocked}
            onTimeUp={() => void handleFinalizeExam()}
          />

          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="lg:hidden"
            onClick={() => setDrawerOpen(true)}
          >
            <LayoutGrid className="h-4 w-4" />
            <span>Soal</span>
          </Button>
        </div>
      </header>

      <AntiCheatGuard
        strikes={antiCheat.strikes}
        isLocked={antiCheat.isLocked}
        isFullscreen={antiCheat.isFullscreen}
        warningModalOpen={antiCheat.warningModalOpen}
        lastViolationMessage={antiCheat.lastViolationMessage}
        shortcutToast={antiCheat.shortcutToast}
        onEnterFullscreen={() => void antiCheat.enterFullscreen()}
        onDismissWarning={() => void antiCheat.dismissWarning()}
        onExitToLogin={onExitToLogin}
      />

      {/* Main Split Workspace */}
      <main className="flex-1 min-h-0 flex gap-4 p-4 lg:p-5 overflow-hidden">
        <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-4">
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch overflow-y-auto lg:overflow-hidden">
            {currentNarrative && (
              <div className="lg:col-span-5 min-h-[260px] lg:min-h-0 lg:h-full">
                <NarrativePane narrative={currentNarrative} fontSize={fontSize} />
              </div>
            )}
            <div
              className={`${
                currentNarrative ? 'lg:col-span-7' : 'lg:col-span-12'
              } min-h-[340px] lg:min-h-0 lg:h-full`}
            >
              {currentQuestion && (
                <QuestionCard
                  question={currentQuestion}
                  questionNumber={examSync.cache.currentIndex + 1}
                  totalQuestions={totalQuestions}
                  answer={examSync.cache.answers[currentQuestion.id]}
                  fontSize={fontSize}
                  disabled={antiCheat.isLocked}
                  onAnswerChange={(val) => examSync.setAnswer(currentQuestion.id, val)}
                />
              )}
            </div>
          </div>

          {/* ANBK Bottom Navigation Bar */}
          <footer className="shrink-0 rounded-xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <Button
              type="button"
              variant="secondary"
              disabled={isFirst}
              onClick={() => examSync.setCurrentIndex(examSync.cache.currentIndex - 1)}
            >
              <ChevronLeft className="h-4 w-4" />
              <span>Soal Sebelumnya</span>
            </Button>

            <Button
              type="button"
              variant={isFlagged ? 'warning' : 'secondary'}
              onClick={() => currentQuestion && examSync.toggleFlag(currentQuestion.id)}
            >
              <Flag className="h-4 w-4" />
              <span>{isFlagged ? 'Batal Ragu-ragu' : 'Ragu-ragu'}</span>
            </Button>

            <div className="flex items-center gap-2">
              {!isLast ? (
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => examSync.setCurrentIndex(examSync.cache.currentIndex + 1)}
                >
                  <span>Soal Berikutnya</span>
                  <ChevronRight className="h-4 w-4" />
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="danger"
                  onClick={() => setConfirmFinishOpen(true)}
                >
                  <Send className="h-4 w-4" />
                  <span>Selesai Ujian</span>
                </Button>
              )}
            </div>
          </footer>
        </div>

        <NavigationGrid
          questions={examSync.cache.shuffledQuestions}
          answers={examSync.cache.answers}
          flaggedQuestions={examSync.cache.flaggedQuestions}
          currentIndex={examSync.cache.currentIndex}
          mobileOpen={drawerOpen}
          onCloseMobile={() => setDrawerOpen(false)}
          onSelectQuestion={(idx) => examSync.setCurrentIndex(idx)}
        />
      </main>

      {/* Finish Confirmation Modal */}
      <Modal
        open={confirmFinishOpen}
        title="Konfirmasi Selesai Ujian"
        onClose={() => setConfirmFinishOpen(false)}
      >
        <div className="space-y-4">
          {submitError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              {submitError}
            </div>
          )}
          <p className="text-sm text-slate-700">
            Pastikan Anda telah memeriksa seluruh jawaban sebelum mengakhiri ujian. Setelah
            dikirim, jawaban tidak dapat diubah kembali.
          </p>
          <div className="grid grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-center text-xs">
            <div>
              <span className="block text-slate-500">Terjawab</span>
              <span className="font-bold font-mono-tabular text-emerald-700 text-base">
                {examSync.answeredCount}
              </span>
            </div>
            <div>
              <span className="block text-slate-500">Ragu-ragu</span>
              <span className="font-bold font-mono-tabular text-amber-700 text-base">
                {examSync.cache.flaggedQuestions.length}
              </span>
            </div>
            <div>
              <span className="block text-slate-500">Belum Dijawab</span>
              <span className="font-bold font-mono-tabular text-slate-700 text-base">
                {Math.max(0, totalQuestions - examSync.answeredCount)}
              </span>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setConfirmFinishOpen(false)}
            >
              Periksa Kembali
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={examSync.isSubmitting}
              onClick={() => void handleFinalizeExam()}
            >
              {examSync.isSubmitting ? 'Mengirim Jawaban...' : 'Ya, Selesaikan Ujian'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
