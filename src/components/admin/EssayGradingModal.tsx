import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck, FileText, Save } from 'lucide-react';
import { computeExamResultScore, saveManualEssayGrades } from '../../lib/supabase';
import {
  AnswerKeyEntry,
  Exam,
  ExamSession,
  Question,
  QUESTION_TYPE_LABELS,
} from '../../types/database';
import { Button } from '../common/Button';
import { MathRenderer } from '../common/MathRenderer';
import { Modal } from '../common/Modal';

interface EssayGradingModalProps {
  open: boolean;
  session: ExamSession | null;
  exam: Exam | null;
  questions: Question[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

export const EssayGradingModal: React.FC<EssayGradingModalProps> = ({
  open,
  session,
  exam,
  questions,
  onClose,
  onSaved,
}) => {
  const [manualScores, setManualScores] = useState<Record<string, number>>({});
  const [manualNotes, setManualNotes] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session || !open) return;
    setManualScores({ ...(session.manualScores || {}) });
    setManualNotes({ ...(session.manualNotes || {}) });
    setError(null);
  }, [session, open]);

  const orderedQuestions = useMemo(() => {
    if (!session) return questions;
    if (!session.questionOrder || session.questionOrder.length === 0) return questions;
    const map = new Map(questions.map((q) => [q.id, q]));
    const ordered: Question[] = session.questionOrder
      .map((id) => map.get(id))
      .filter((q): q is Question => Boolean(q));
    for (const q of questions) {
      if (!ordered.some((item) => item.id === q.id)) ordered.push(q);
    }
    return ordered;
  }, [questions, session]);

  const essayQuestions = useMemo(
    () =>
      orderedQuestions.filter(
        (q) => q.type === 'esai_uraian' || q.type === 'esai'
      ),
    [orderedQuestions]
  );

  const liveComputation = useMemo(() => {
    if (!session || orderedQuestions.length === 0) {
      return { score: session?.score ?? 0, correctCount: session?.correctCount ?? 0, totalQuestions: session?.totalQuestions ?? 0 };
    }
    const keys: Record<string, AnswerKeyEntry> = {};
    for (const q of orderedQuestions) {
      keys[q.id] = {
        type: q.type,
        correctOptionIds: q.correctOptionIds,
        essayKeywords: q.essayKeywords,
        matchingPairs: q.matchingPairs || [],
        weight: q.weight,
      };
    }
    return computeExamResultScore({
      keys,
      answers: session.answers || {},
      manualScores,
    });
  }, [session, orderedQuestions, manualScores]);

  if (!session) return null;

  const kkm = exam?.kkm ?? 75;
  const passed = liveComputation.score >= kkm;

  const handleSave = async (publishResult: boolean) => {
    setError(null);
    setSaving(true);
    try {
      await saveManualEssayGrades({
        sessionId: session.id,
        examId: session.examId,
        answers: session.answers || {},
        manualScores,
        manualNotes,
        publishResult,
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan penilaian esai.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Koreksi Esai & Publikasi Nilai Peserta"
      maxWidthClass="max-w-4xl"
      onClose={onClose}
    >
      <div className="space-y-4">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800">
            {error}
          </div>
        )}

        {/* Header Summary */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5 text-xs text-slate-600">
            <p className="text-sm font-bold text-slate-950">{session.studentName}</p>
            <p>
              NISN <span className="font-mono-tabular">{session.nisn}</span> · Kelas{' '}
              {session.className}
            </p>
            <p>
              {session.subject} ({session.gradeLevel})
            </p>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right">
              <span className="block text-[11px] font-medium text-slate-500">
                Pratinjau Nilai Akhir (KKM {kkm})
              </span>
              <span
                className={`text-2xl font-bold font-mono-tabular ${
                  passed ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {liveComputation.score}
              </span>
            </div>
            <span
              className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                passed
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-900'
              }`}
            >
              {passed ? 'TUNTAS' : 'DI BAWAH KKM'}
            </span>
          </div>
        </div>

        {/* Essay Questions List */}
        {essayQuestions.length === 0 ? (
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-xs text-[#1a365d] space-y-1">
            <p className="font-bold flex items-center gap-1.5">
              <FileText className="h-4 w-4" />
              Tidak Ada Soal Esai pada Paket Ini
            </p>
            <p>
              Seluruh soal pada ujian ini bertipe objektif dan telah dihitung otomatis. Klik{' '}
              <span className="font-semibold">Simpan &amp; Publikasikan Hasil</span> agar siswa dapat
              melihat nilai dan mencetak laporan PDF.
            </p>
          </div>
        ) : (
          <div className="max-h-[55vh] overflow-y-auto cbt-scroll space-y-4 pr-1">
            {essayQuestions.map((q) => {
              const studentRaw = session.answers?.[q.id];
              const studentText =
                typeof studentRaw === 'string' && studentRaw.trim()
                  ? studentRaw
                  : '(Peserta tidak mengisi jawaban)';
              const maxW = q.weight || 1;
              const currentScore =
                typeof manualScores[q.id] === 'number' ? manualScores[q.id] : 0;

              return (
                <div
                  key={q.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <span className="text-xs font-bold text-[#1a365d]">
                      Soal No. {q.orderIndex} · {QUESTION_TYPE_LABELS[q.type]}
                    </span>
                    <span className="text-xs font-mono-tabular font-semibold text-slate-600">
                      Maksimal Skor: {maxW}
                    </span>
                  </div>

                  <div className="text-xs text-slate-900">
                    <MathRenderer content={q.prompt} />
                  </div>

                  {q.essayKeywords.length > 0 && (
                    <div className="rounded-lg border border-blue-100 bg-blue-50/60 px-3 py-2 text-xs text-[#1a365d]">
                      <span className="font-semibold">Pedoman / Kata Kunci:</span>{' '}
                      {q.essayKeywords.join('; ')}
                    </div>
                  )}

                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                    <span className="block text-[11px] font-semibold text-slate-500">
                      Jawaban Peserta:
                    </span>
                    <p className="text-xs text-slate-900 whitespace-pre-wrap leading-relaxed">
                      {studentText}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start pt-1">
                    <div className="sm:col-span-4 space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        Nilai Guru (0 – {maxW})
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={maxW}
                        step="0.5"
                        value={manualScores[q.id] ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === '') {
                            setManualScores((prev) => {
                              const copy = { ...prev };
                              delete copy[q.id];
                              return copy;
                            });
                            return;
                          }
                          const num = Math.max(0, Math.min(maxW, Number(raw) || 0));
                          setManualScores((prev) => ({ ...prev, [q.id]: num }));
                        }}
                        placeholder={`0 - ${maxW}`}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular font-bold text-slate-900 focus:border-[#1e4e8c] focus:outline-none"
                      />
                      <div className="flex flex-wrap gap-1">
                        {[0, 0.5, 0.75, 1].map((pct) => {
                          const preset = Math.round(maxW * pct * 2) / 2;
                          return (
                            <button
                              key={pct}
                              type="button"
                              onClick={() =>
                                setManualScores((prev) => ({ ...prev, [q.id]: preset }))
                              }
                              className={`rounded border px-2 py-0.5 text-[11px] font-mono-tabular cursor-pointer ${
                                currentScore === preset
                                  ? 'border-[#1e4e8c] bg-blue-50 text-[#1a365d] font-bold'
                                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              {preset}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="sm:col-span-8 space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        Catatan / Umpan Balik Guru untuk Siswa (Opsional)
                      </label>
                      <textarea
                        rows={2}
                        value={manualNotes[q.id] || ''}
                        onChange={(e) =>
                          setManualNotes((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder="Tuliskan catatan koreksi agar siswa tahu bagian mana yang perlu dipelajari kembali..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1e4e8c] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Tutup
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => void handleSave(false)}
            >
              <Save className="h-4 w-4" />
              <span>Simpan Draft (Belum Dirilis)</span>
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={saving}
              onClick={() => void handleSave(true)}
            >
              {session.gradingStatus === 'graded' ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <ClipboardCheck className="h-4 w-4" />
              )}
              <span>
                {saving ? 'Menyimpan...' : 'Simpan & Publikasikan Hasil ke Siswa'}
              </span>
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
