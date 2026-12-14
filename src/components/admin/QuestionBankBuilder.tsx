import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  Layers,
  Save,
  Search,
  Shuffle,
  Square,
  Trash2,
} from 'lucide-react';
import { formatExamTextForDocument } from '../../lib/examExporter';
import {
  Exam,
  Narrative,
  Question,
  QUESTION_TYPE_LABELS,
  QuestionType,
} from '../../types/database';
import { Button } from '../common/Button';

interface QuestionBankBuilderProps {
  selectedExam: Exam;
  exams: Exam[];
  allQuestions: Question[];
  allNarratives: Narrative[];
  onSavePackageOrder: (selectedQuestionIds: string[]) => Promise<void>;
}

export const QuestionBankBuilder: React.FC<QuestionBankBuilderProps> = ({
  selectedExam,
  exams,
  allQuestions,
  allNarratives,
  onSavePackageOrder,
}) => {
  const [sourceExamFilter, setSourceExamFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | QuestionType>('all');
  const [searchText, setSearchText] = useState('');
  const [randomCount, setRandomCount] = useState<number>(10);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const initialPackageIds = useMemo(() => {
    if (selectedExam.selectedQuestionIds && selectedExam.selectedQuestionIds.length > 0) {
      const validIds = new Set(allQuestions.map((q) => q.id));
      return selectedExam.selectedQuestionIds.filter((id) => validIds.has(id));
    }
    return allQuestions
      .filter((q) => q.examId === selectedExam.id)
      .sort((a, b) => a.orderIndex - b.orderIndex)
      .map((q) => q.id);
  }, [selectedExam.id, selectedExam.selectedQuestionIds, allQuestions]);

  const [draftIds, setDraftIds] = useState<string[]>(initialPackageIds);

  useEffect(() => {
    setDraftIds(initialPackageIds);
    setFeedback(null);
  }, [initialPackageIds]);

  const examNameById = useMemo(
    () => new Map(exams.map((ex) => [ex.id, `${ex.subject} (${ex.gradeLevel})`])),
    [exams]
  );

  const narrativeMap = useMemo(
    () => new Map(allNarratives.map((n) => [n.id, n])),
    [allNarratives]
  );

  const questionMap = useMemo(
    () => new Map(allQuestions.map((q) => [q.id, q])),
    [allQuestions]
  );

  const draftSet = useMemo(() => new Set(draftIds), [draftIds]);

  const filteredPool = useMemo(() => {
    const qLower = searchText.trim().toLowerCase();
    return allQuestions.filter((q) => {
      if (sourceExamFilter !== 'all' && q.examId !== sourceExamFilter) return false;
      if (typeFilter !== 'all' && q.type !== typeFilter) return false;
      if (qLower) {
        const plain = formatExamTextForDocument(q.prompt).toLowerCase();
        const examLabel = (examNameById.get(q.examId) || '').toLowerCase();
        if (!plain.includes(qLower) && !examLabel.includes(qLower)) return false;
      }
      return true;
    });
  }, [allQuestions, sourceExamFilter, typeFilter, searchText, examNameById]);

  const selectedQuestionsList = useMemo(
    () =>
      draftIds
        .map((id) => questionMap.get(id))
        .filter((q): q is Question => Boolean(q)),
    [draftIds, questionMap]
  );

  const totalWeight = useMemo(
    () => selectedQuestionsList.reduce((sum, q) => sum + (q.weight || 1), 0),
    [selectedQuestionsList]
  );

  const essayCount = useMemo(
    () =>
      selectedQuestionsList.filter(
        (q) => q.type === 'esai' || q.type === 'esai_uraian'
      ).length,
    [selectedQuestionsList]
  );

  const hasUnsavedChanges = useMemo(() => {
    if (draftIds.length !== initialPackageIds.length) return true;
    return draftIds.some((id, i) => id !== initialPackageIds[i]);
  }, [draftIds, initialPackageIds]);

  const toggleQuestion = (qId: string) => {
    setDraftIds((prev) =>
      prev.includes(qId) ? prev.filter((id) => id !== qId) : [...prev, qId]
    );
  };

  const handleSelectAllFiltered = () => {
    setDraftIds((prev) => {
      const next = [...prev];
      const existing = new Set(prev);
      for (const q of filteredPool) {
        if (!existing.has(q.id)) {
          next.push(q.id);
          existing.add(q.id);
        }
      }
      return next;
    });
  };

  const handlePickRandom = () => {
    const candidates = filteredPool.filter((q) => !draftSet.has(q.id));
    if (candidates.length === 0) return;
    const count = Math.max(1, Math.min(candidates.length, randomCount || 1));
    const shuffled = [...candidates];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const picked = shuffled.slice(0, count).map((q) => q.id);
    setDraftIds((prev) => [...prev, ...picked]);
  };

  const handleMove = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= draftIds.length) return;
    const next = [...draftIds];
    [next[idx], next[target]] = [next[target], next[idx]];
    setDraftIds(next);
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      await onSavePackageOrder(draftIds);
      setFeedback(
        `Paket soal untuk "${selectedExam.subject}" berhasil disusun (${draftIds.length} butir soal aktif).`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal menyusun paket soal.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5">
          <h3 className="text-sm font-bold text-[#1a365d] flex items-center gap-2">
            <Layers className="h-4 w-4 text-[#1e4e8c]" />
            Susun Paket Soal Ujian dari Bank Soal ({selectedExam.subject} — {selectedExam.gradeLevel})
          </h3>
          <p className="text-xs text-slate-600">
            Centang butir soal dari seluruh Bank Soal untuk dimasukkan ke paket ujian ini, atur urutannya,
            lalu klik <span className="font-semibold">Simpan &amp; Kompilasi Paket Soal</span>. Wacana
            yang tertaut akan ikut terbawa secara otomatis.
          </p>
        </div>

        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={saving}
          onClick={() => void handleSave()}
        >
          <Save className="h-4 w-4" />
          <span>
            {saving
              ? 'Menyimpan Paket...'
              : `Simpan & Kompilasi Paket (${draftIds.length} Soal)`}
          </span>
        </Button>
      </div>

      {feedback && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {feedback}
        </div>
      )}

      {hasUnsavedChanges && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900">
          Ada perubahan susunan paket yang belum disimpan. Klik &ldquo;Simpan &amp; Kompilasi Paket&rdquo; untuk menerapkan ke siswa.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column: Global Question Bank Pool */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                Bank Soal Tersedia ({filteredPool.length} dari {allQuestions.length} soal)
              </h4>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={filteredPool.length === 0}
                  onClick={handleSelectAllFiltered}
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  <span>Pilih Terfilter</span>
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Cari isi soal..."
                  className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 py-1.5 text-xs focus:border-[#1e4e8c] focus:outline-none"
                />
              </div>

              <select
                value={sourceExamFilter}
                onChange={(e) => setSourceExamFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="all">Semua Sumber Ujian</option>
                {exams.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.subject} ({ex.gradeLevel})
                  </option>
                ))}
              </select>

              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'all' | QuestionType)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="all">Semua Tipe Soal</option>
                {(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map((key) => (
                  <option key={key} value={key}>
                    {QUESTION_TYPE_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span className="text-slate-600">Ambil acak dari filter:</span>
              <input
                type="number"
                min={1}
                max={150}
                value={randomCount}
                onChange={(e) => setRandomCount(Math.max(1, Number(e.target.value) || 1))}
                className="w-16 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-tabular text-center"
              />
              <Button type="button" size="sm" variant="secondary" onClick={handlePickRandom}>
                <Shuffle className="h-3.5 w-3.5" />
                <span>Acak &amp; Tambah</span>
              </Button>
            </div>
          </div>

          <div className="max-h-[540px] overflow-y-auto cbt-scroll divide-y divide-slate-200">
            {filteredPool.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Tidak ada soal di Bank Soal yang cocok dengan filter saat ini.
              </div>
            ) : (
              filteredPool.map((q) => {
                const picked = draftSet.has(q.id);
                const nar = q.narrativeId ? narrativeMap.get(q.narrativeId) : undefined;
                const snippet = formatExamTextForDocument(q.prompt);
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => toggleQuestion(q.id)}
                    className={`w-full text-left p-3.5 flex items-start gap-3 transition-colors cursor-pointer ${
                      picked ? 'bg-blue-50/70 hover:bg-blue-50' : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <span className="mt-0.5 shrink-0 text-[#1e4e8c]">
                      {picked ? (
                        <CheckSquare className="h-4 w-4" />
                      ) : (
                        <Square className="h-4 w-4 text-slate-400" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                          {QUESTION_TYPE_LABELS[q.type]}
                        </span>
                        <span className="text-slate-500 font-mono-tabular">
                          Bobot {q.weight}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-500 truncate">
                          Asal: {examNameById.get(q.examId) || 'Bank Umum'}
                        </span>
                        {nar && (
                          <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[#1a365d] font-medium truncate max-w-[180px]">
                            Wacana: {nar.title}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-900 line-clamp-2">
                        {snippet || '(Soal bergambar)'}
                      </p>
                    </div>
                    {picked && (
                      <span className="shrink-0 inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                        <Check className="h-3 w-3" />
                        Dipilih
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Compiled Package Order */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                Isi Paket Soal Terpilih ({selectedQuestionsList.length})
              </h4>
              {draftIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDraftIds([])}
                  className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                >
                  Kosongkan Paket
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
              <span>
                Total Bobot: <strong className="font-mono-tabular text-slate-900">{totalWeight}</strong>
              </span>
              <span>·</span>
              <span>
                Soal Esai: <strong className="font-mono-tabular text-slate-900">{essayCount}</strong>
              </span>
            </div>
          </div>

          <div className="max-h-[540px] overflow-y-auto cbt-scroll divide-y divide-slate-200">
            {selectedQuestionsList.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Belum ada soal dipilih ke dalam paket ini. Centang soal di panel Bank Soal sebelah
                kiri.
              </div>
            ) : (
              selectedQuestionsList.map((q, idx) => (
                <div
                  key={q.id}
                  className="p-3 flex items-start justify-between gap-2.5 bg-white hover:bg-slate-50/75"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#1e4e8c] text-white text-[11px] font-bold font-mono-tabular">
                      {idx + 1}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[11px] font-semibold text-slate-600">
                        {QUESTION_TYPE_LABELS[q.type]} · Bobot {q.weight}
                      </div>
                      <p className="text-xs text-slate-900 line-clamp-2">
                        {formatExamTextForDocument(q.prompt) || '(Soal bergambar)'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMove(idx, -1)}
                      title="Naikkan urutan"
                      className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === selectedQuestionsList.length - 1}
                      onClick={() => handleMove(idx, 1)}
                      title="Turunkan urutan"
                      className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleQuestion(q.id)}
                      title="Keluarkan dari paket"
                      className="rounded border border-slate-200 p-1 text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
