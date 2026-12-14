import React, { useMemo, useRef, useState } from 'react';
import {
  Bold,
  BookOpen,
  Check,
  ImagePlus,
  Italic,
  Plus,
  Sigma,
  Trash2,
  Underline,
} from 'lucide-react';
import {
  compressImageToWebP,
  formatBytes,
  generateId,
} from '../../lib/crypto';
import { convertClipboardToRichMarkdown } from '../../lib/tablePaste';
import {
  MatchingPair,
  Narrative,
  Question,
  QUESTION_TYPE_LABELS,
  QuestionOption,
  QuestionType,
} from '../../types/database';
import { Button } from '../common/Button';
import { MathRenderer } from '../common/MathRenderer';
import { NarrativeEditor } from './NarrativeEditor';

interface QuestionEditorProps {
  examId: string;
  narratives: Narrative[];
  initialQuestion?: Question | null;
  nextOrderIndex: number;
  onSaveQuestion: (question: Omit<Question, 'createdAt' | 'updatedAt'>) => Promise<void>;
  onSaveNarrative: (narrative: Omit<Narrative, 'createdAt' | 'updatedAt'>) => Promise<void>;
  onCancel: () => void;
}

const latexPresets = [
  { label: 'Integral', snippet: '$$\\int_{a}^{b} x^2\\,dx$$' },
  { label: 'Pecahan', snippet: '$\\frac{a}{b}$' },
  { label: 'Akar', snippet: '$\\sqrt{b^2 - 4ac}$' },
  { label: 'H₂SO₄', snippet: '$\\text{H}_2\\text{SO}_4$' },
  { label: 'Reaksi', snippet: '$$6\\text{CO}_2 + 6\\text{H}_2\\text{O} \\xrightarrow{\\text{cahaya}} \\text{C}_6\\text{H}_{12}\\text{O}_6 + 6\\text{O}_2$$' },
  { label: 'Sigma', snippet: '$$\\sum_{i=1}^{n} x_i$$' },
];

export const QuestionEditor: React.FC<QuestionEditorProps> = ({
  examId,
  narratives,
  initialQuestion,
  nextOrderIndex,
  onSaveQuestion,
  onSaveNarrative,
  onCancel,
}) => {
  const [type, setType] = useState<QuestionType>(initialQuestion?.type ?? 'pg');
  const [orderIndex, setOrderIndex] = useState<number>(
    initialQuestion?.orderIndex ?? nextOrderIndex
  );
  const [weight, setWeight] = useState<number>(initialQuestion?.weight ?? 1);
  const [narrativeId, setNarrativeId] = useState<string>(
    initialQuestion?.narrativeId ?? ''
  );
  const [prompt, setPrompt] = useState<string>(initialQuestion?.prompt ?? '');
  const [imageUrl, setImageUrl] = useState<string>(initialQuestion?.imageUrl ?? '');
  const [compressionInfo, setCompressionInfo] = useState<string>('');
  const [options, setOptions] = useState<QuestionOption[]>(
    initialQuestion?.options?.length
      ? initialQuestion.options
      : [
          { id: 'opt_a', text: '' },
          { id: 'opt_b', text: '' },
          { id: 'opt_c', text: '' },
          { id: 'opt_d', text: '' },
        ]
  );
  const [correctOptionIds, setCorrectOptionIds] = useState<string[]>(
    initialQuestion?.correctOptionIds ?? ['opt_a']
  );
  const [essayKeywordsText, setEssayKeywordsText] = useState<string>(
    initialQuestion?.essayKeywords?.join(', ') ?? ''
  );
  const [blankAnswers, setBlankAnswers] = useState<string[]>(
    initialQuestion?.type === 'fill_in_blank' ? initialQuestion.essayKeywords || [''] : ['']
  );
  const [matchingPairs, setMatchingPairs] = useState<MatchingPair[]>(
    initialQuestion?.matchingPairs?.length
      ? initialQuestion.matchingPairs
      : [
          { id: 'pair_1', left: '', right: '' },
          { id: 'pair_2', left: '', right: '' },
          { id: 'pair_3', left: '', right: '' },
        ]
  );

  // Quick inline Narrative creator toggle
  const [showNewNarrative, setShowNewNarrative] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);

  const detectedBlankCount = useMemo(() => {
    const matches = prompt.match(/(\[\[blank\]\]|_{3,})/g);
    return Math.max(1, matches ? matches.length : 1);
  }, [prompt]);

  const handleTypeChange = (nextType: QuestionType) => {
    setType(nextType);
    if (nextType === 'true_false') {
      setCorrectOptionIds(['true']);
    } else if (nextType === 'pg' && (!correctOptionIds[0] || !options.some((o) => o.id === correctOptionIds[0]))) {
      setCorrectOptionIds([options[0]?.id || 'opt_a']);
    }
  };

  const insertSnippetAtCursor = (snippet: string) => {
    const el = promptRef.current;
    if (!el) {
      setPrompt((prev) => `${prev}${prev ? ' ' : ''}${snippet}`);
      return;
    }
    const start = el.selectionStart ?? prompt.length;
    const end = el.selectionEnd ?? prompt.length;
    const next = prompt.slice(0, start) + snippet + prompt.slice(end);
    setPrompt(next);
    window.setTimeout(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    }, 0);
  };

  const wrapSelection = (prefix: string, suffix: string) => {
    const el = promptRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const selected = prompt.slice(start, end) || 'teks';
    const next = prompt.slice(0, start) + prefix + selected + suffix + prompt.slice(end);
    setPrompt(next);
    window.setTimeout(() => {
      el.focus();
    }, 0);
  };

  const handlePastePrompt = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const converted = convertClipboardToRichMarkdown(e.clipboardData);
    if (!converted) return;

    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart ?? prompt.length;
    const end = el.selectionEnd ?? prompt.length;
    const next = prompt.slice(0, start) + converted + prompt.slice(end);
    setPrompt(next);
    const nextCursor = start + converted.length;
    window.setTimeout(() => {
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    }, 0);
  };

  const handleImageUpload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const res = await compressImageToWebP(file);
      const info = `${formatBytes(res.originalBytes)} → WebP ${formatBytes(res.compressedBytes)} (${res.width}×${res.height})`;
      setImageUrl(res.dataUrl);
      setCompressionInfo(info);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengompres gambar ke WebP.');
    }
  };

  const handleToggleCorrect = (optId: string) => {
    if (type === 'pg' || type === 'true_false') {
      setCorrectOptionIds([optId]);
    } else {
      setCorrectOptionIds((prev) =>
        prev.includes(optId) ? prev.filter((id) => id !== optId) : [...prev, optId]
      );
    }
  };

  const handleAddOption = () => {
    if (options.length >= 10) return;
    const id = `opt_${Date.now().toString(36)}_${options.length}`;
    setOptions([...options, { id, text: '' }]);
  };

  const handleAddMatchingPair = () => {
    if (matchingPairs.length >= 10) return;
    setMatchingPairs([
      ...matchingPairs,
      { id: `pair_${matchingPairs.length + 1}_${Date.now().toString(36)}`, left: '', right: '' },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!prompt.trim()) {
      setError('Teks pertanyaan soal wajib diisi.');
      return;
    }

    let finalOptions: QuestionOption[] = [];
    let finalCorrectIds: string[] = [];
    let finalKeywords: string[] = [];
    let finalPairs: MatchingPair[] = [];

    if (type === 'pg' || type === 'pg_kompleks') {
      finalOptions = options.filter((o) => o.text.trim().length > 0);
      if (finalOptions.length < 2) {
        setError('Minimal harus ada 2 opsi jawaban terisi.');
        return;
      }
      finalCorrectIds = correctOptionIds.filter((id) =>
        finalOptions.some((o) => o.id === id)
      );
      if (finalCorrectIds.length === 0) {
        setError('Pilih minimal 1 kunci jawaban yang benar.');
        return;
      }
    } else if (type === 'true_false') {
      finalOptions = [
        { id: 'true', text: 'Benar' },
        { id: 'false', text: 'Salah' },
      ];
      finalCorrectIds = [correctOptionIds[0] === 'false' ? 'false' : 'true'];
    } else if (type === 'fill_in_blank') {
      finalKeywords = Array.from({ length: detectedBlankCount }, (_, i) =>
        (blankAnswers[i] || '').trim()
      );
      if (finalKeywords.some((k) => !k)) {
        setError('Setiap kotak kunci jawaban Fill in the Blank wajib diisi.');
        return;
      }
    } else if (type === 'matching') {
      finalPairs = matchingPairs.filter(
        (p) => p.left.trim().length > 0 && p.right.trim().length > 0
      );
      if (finalPairs.length < 2) {
        setError('Minimal harus ada 2 pasangan terisi pada soal Mix & Match.');
        return;
      }
    } else if (type === 'ordering') {
      finalOptions = options.filter((o) => o.text.trim().length > 0);
      if (finalOptions.length < 2) {
        setError('Minimal harus ada 2 item urutan terisi.');
        return;
      }
      // Stored in the exact canonical order entered by the teacher
      finalCorrectIds = finalOptions.map((o) => o.id);
    } else if (type === 'esai' || type === 'esai_uraian') {
      finalKeywords = essayKeywordsText
        .split(/[,;]/)
        .map((k) => k.trim())
        .filter(Boolean);
    }

    setSaving(true);
    try {
      await onSaveQuestion({
        id: initialQuestion?.id ?? generateId('q'),
        examId,
        narrativeId,
        orderIndex,
        type,
        prompt: prompt.trim(),
        imageUrl,
        options: finalOptions,
        correctOptionIds: finalCorrectIds,
        essayKeywords: finalKeywords,
        matchingPairs: finalPairs,
        weight,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan soal.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Tipe Soal
          </label>
          <select
            value={type}
            onChange={(e) => handleTypeChange(e.target.value as QuestionType)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1e4e8c] focus:outline-none"
          >
            {(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map((key) => (
              <option key={key} value={key}>
                {QUESTION_TYPE_LABELS[key]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Nomor Urut
          </label>
          <input
            type="number"
            min={1}
            max={200}
            value={orderIndex}
            onChange={(e) => setOrderIndex(Number(e.target.value) || 1)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular text-slate-900 focus:border-[#1e4e8c] focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Bobot Skor
          </label>
          <input
            type="number"
            min={1}
            max={100}
            value={weight}
            onChange={(e) => setWeight(Number(e.target.value) || 1)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular text-slate-900 focus:border-[#1e4e8c] focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Tautan Wacana / Narasi
          </label>
          <div className="flex gap-2">
            <select
              value={narrativeId}
              onChange={(e) => setNarrativeId(e.target.value)}
              className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1e4e8c] focus:outline-none"
            >
              <option value="">Tanpa Wacana</option>
              {narratives.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            </select>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setShowNewNarrative((v) => !v)}
              title="Buat Wacana Baru"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Baru
            </Button>
          </div>
        </div>
      </div>

      {showNewNarrative && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-slate-900">
              Buat Wacana / Stimulus Baru (Teks, Tabel, Grafik, Gambar, Video)
            </h4>
          </div>
          <NarrativeEditor
            examId={examId}
            onSave={async (nar) => {
              await onSaveNarrative(nar);
              setNarrativeId(nar.id);
              setShowNewNarrative(false);
            }}
            onCancel={() => setShowNewNarrative(false)}
          />
        </div>
      )}

      {/* Rich Text + KaTeX Split Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-700">
              Editor Pertanyaan &amp; Rumus LaTeX
            </label>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => wrapSelection('**', '**')}
                title="Tebal"
                className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <Bold className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => wrapSelection('*', '*')}
                title="Miring"
                className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <Italic className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => wrapSelection('__', '__')}
                title="Garis Bawah"
                className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <Underline className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 mr-1">
              <Sigma className="h-3.5 w-3.5 text-[#1e4e8c]" />
              Sisip:
            </span>
            {type === 'fill_in_blank' && (
              <button
                type="button"
                onClick={() => insertSnippetAtCursor('___')}
                className="rounded border border-[#1e4e8c] bg-blue-50 px-2 py-1 text-[11px] font-bold text-[#1a365d] hover:bg-blue-100 cursor-pointer"
              >
                + Kotak Kosong (___)
              </button>
            )}
            {latexPresets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => insertSnippetAtCursor(preset.snippet)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-blue-50 hover:border-[#2b6cb0] cursor-pointer"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <textarea
            ref={promptRef}
            rows={6}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onPaste={handlePastePrompt}
            placeholder={
              type === 'fill_in_blank'
                ? 'Contoh: Ibu kota Indonesia yang baru adalah ___ dan terletak di Pulau ___.'
                : 'Tulis soal di sini atau tempel dari Word... Gunakan $...$ untuk rumus sebaris atau $$...$$ untuk rumus blok.'
            }
            className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900 font-mono-tabular focus:border-[#1e4e8c] focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
              <ImagePlus className="h-3.5 w-3.5 text-[#1e4e8c]" />
              <span>Sisip Gambar Soal (Kompres WebP)</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleImageUpload(e.target.files?.[0])}
              />
            </label>
            {imageUrl && (
              <button
                type="button"
                onClick={() => {
                  setImageUrl('');
                  setCompressionInfo('');
                }}
                className="text-xs font-medium text-red-600 hover:underline cursor-pointer"
              >
                Hapus Gambar
              </button>
            )}
          </div>
          {compressionInfo && (
            <p className="text-xs font-mono-tabular text-emerald-700">
              Terkompresi: {compressionInfo}
            </p>
          )}
        </div>

        {/* Live KaTeX Preview */}
        <div className="flex flex-col rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
          <div className="border-b border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700">
            Pratinjau Langsung (KaTeX &amp; Gambar)
          </div>
          <div className="flex-1 p-4 space-y-3 text-sm text-slate-900">
            {imageUrl && (
              <img
                src={imageUrl}
                alt="Pratinjau gambar soal"
                referrerPolicy="no-referrer"
                className="max-h-44 rounded border border-slate-200 bg-white object-contain"
              />
            )}
            {prompt ? (
              <MathRenderer content={prompt} />
            ) : (
              <p className="text-xs text-slate-400 italic">
                Pratinjau pertanyaan dan rumus matematika/kimia akan muncul di sini...
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Type-Specific Answer Configuration */}
      {(type === 'pg' || type === 'pg_kompleks') && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700">
              Opsi Jawaban (
              {type === 'pg' ? 'Pilih 1 Kunci Benar' : 'Pilih Lebih dari 1 Kunci Benar'})
            </label>
            {options.length < 6 && (
              <Button type="button" size="sm" variant="secondary" onClick={handleAddOption}>
                <Plus className="h-3.5 w-3.5" />
                Tambah Opsi
              </Button>
            )}
          </div>

          <div className="space-y-2.5">
            {options.map((opt, idx) => {
              const isCorrect = correctOptionIds.includes(opt.id);
              const letter = String.fromCharCode(65 + idx);
              return (
                <div
                  key={opt.id}
                  className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg border border-slate-200 bg-white p-2.5"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleCorrect(opt.id)}
                    className={`flex h-9 w-28 shrink-0 items-center justify-center gap-1.5 rounded-md border text-xs font-bold transition-colors cursor-pointer ${
                      isCorrect
                        ? 'border-emerald-700 bg-emerald-600 text-white'
                        : 'border-slate-300 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {isCorrect && <Check className="h-3.5 w-3.5" />}
                    <span>Kunci {letter}</span>
                  </button>
                  <input
                    type="text"
                    value={opt.text}
                    onChange={(e) =>
                      setOptions((prev) =>
                        prev.map((item) =>
                          item.id === opt.id ? { ...item, text: e.target.value } : item
                        )
                      )
                    }
                    placeholder={`Teks opsi ${letter} (mendukung LaTeX $...$)`}
                    className="flex-1 rounded-md border border-slate-200 px-3 py-1.5 text-sm focus:border-[#1e4e8c] focus:outline-none"
                  />
                  {opt.text.includes('$') && (
                    <div className="px-2 text-xs text-slate-700 max-w-xs truncate">
                      <MathRenderer content={opt.text} />
                    </div>
                  )}
                  {options.length > 2 && (
                    <button
                      type="button"
                      onClick={() =>
                        setOptions((prev) => prev.filter((item) => item.id !== opt.id))
                      }
                      aria-label={`Hapus opsi ${letter}`}
                      className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {type === 'true_false' && (
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-700">
            Kunci Jawaban Pernyataan
          </label>
          <div className="flex gap-3">
            {[
              { id: 'true', label: 'Benar (True)' },
              { id: 'false', label: 'Salah (False)' },
            ].map((item) => {
              const active = correctOptionIds[0] === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setCorrectOptionIds([item.id])}
                  className={`rounded-lg border px-5 py-2.5 text-sm font-bold cursor-pointer ${
                    active
                      ? 'border-emerald-700 bg-emerald-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {type === 'fill_in_blank' && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="space-y-1">
            <label className="block text-xs font-bold text-slate-800">
              Kunci Jawaban Tiap Bagian Kosong ({detectedBlankCount} isian terdeteksi)
            </label>
            <p className="text-xs text-slate-600">
              Gunakan pemisah <code className="font-mono-tabular bg-white px-1 rounded">|</code>{' '}
              jika ada sinonim jawaban (contoh: <code className="font-mono-tabular">amperemeter|ammeter</code>).
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Array.from({ length: detectedBlankCount }, (_, idx) => (
              <div key={idx}>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Kunci Isian {idx + 1}
                </label>
                <input
                  type="text"
                  value={blankAnswers[idx] ?? ''}
                  onChange={(e) => {
                    const next = [...blankAnswers];
                    next[idx] = e.target.value;
                    setBlankAnswers(next);
                  }}
                  placeholder={`Jawaban benar isian ${idx + 1}`}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {type === 'matching' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700">
              Pasangan Mix &amp; Match (Kiri ↔ Kanan — sisi kanan diacak otomatis untuk siswa)
            </label>
            {matchingPairs.length < 10 && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={handleAddMatchingPair}
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Pasangan
              </Button>
            )}
          </div>
          <div className="space-y-2">
            {matchingPairs.map((pair, idx) => (
              <div
                key={pair.id}
                className="grid grid-cols-1 sm:grid-cols-11 gap-2 items-center rounded-lg border border-slate-200 bg-white p-2.5"
              >
                <input
                  type="text"
                  value={pair.left}
                  onChange={(e) =>
                    setMatchingPairs((prev) =>
                      prev.map((p) =>
                        p.id === pair.id ? { ...p, left: e.target.value } : p
                      )
                    )
                  }
                  placeholder={`Premis Kiri ${idx + 1}`}
                  className="sm:col-span-5 rounded-md border border-slate-200 px-3 py-1.5 text-sm"
                />
                <input
                  type="text"
                  value={pair.right}
                  onChange={(e) =>
                    setMatchingPairs((prev) =>
                      prev.map((p) =>
                        p.id === pair.id ? { ...p, right: e.target.value } : p
                      )
                    )
                  }
                  placeholder={`Pasangan Kanan ${idx + 1} (mendukung LaTeX)`}
                  className="sm:col-span-5 rounded-md border border-slate-200 px-3 py-1.5 text-sm"
                />
                {matchingPairs.length > 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      setMatchingPairs((prev) => prev.filter((p) => p.id !== pair.id))
                    }
                    className="sm:col-span-1 flex justify-center p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                    aria-label="Hapus pasangan"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {type === 'ordering' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700">
              Item Pengurutan (Masukkan sesuai urutan yang BENAR dari 1 ke bawah)
            </label>
            {options.length < 10 && (
              <Button type="button" size="sm" variant="secondary" onClick={handleAddOption}>
                <Plus className="h-3.5 w-3.5" />
                Tambah Langkah
              </Button>
            )}
          </div>
          <div className="space-y-2">
            {options.map((opt, idx) => (
              <div
                key={opt.id}
                className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white p-2.5"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#1e4e8c] text-white text-xs font-bold font-mono-tabular">
                  {idx + 1}
                </span>
                <input
                  type="text"
                  value={opt.text}
                  onChange={(e) =>
                    setOptions((prev) =>
                      prev.map((item) =>
                        item.id === opt.id ? { ...item, text: e.target.value } : item
                      )
                    )
                  }
                  placeholder={`Urutan benar ke-${idx + 1}`}
                  className="flex-1 rounded-md border border-slate-200 px-3 py-1.5 text-sm"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      setOptions((prev) => prev.filter((item) => item.id !== opt.id))
                    }
                    className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {type === 'esai' && (
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Kata Kunci Penilaian Esai Singkat (pisahkan dengan koma)
          </label>
          <input
            type="text"
            value={essayKeywordsText}
            onChange={(e) => setEssayKeywordsText(e.target.value)}
            placeholder="Contoh: menurun, hambatan, lebih kecil"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1e4e8c] focus:outline-none"
          />
        </div>
      )}

      {type === 'esai_uraian' && (
        <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/60 p-4">
          <div className="space-y-1">
            <p className="text-xs font-bold text-[#1a365d]">
              Soal Esai Uraian Panjang — Penilaian Manual Guru
            </p>
            <p className="text-xs text-slate-600">
              Nilai untuk tipe soal ini diinput manual oleh guru (0 sampai Bobot Skor maksimal{' '}
              <span className="font-mono-tabular font-bold">{weight}</span>). Hasil ujian siswa akan
              ditahan otomatis sampai guru menyelesaikan koreksi.
            </p>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Pedoman Penskoran / Rubrik Penilaian (Opsional — pisahkan dengan koma atau titik koma)
            </label>
            <textarea
              rows={2}
              value={essayKeywordsText}
              onChange={(e) => setEssayKeywordsText(e.target.value)}
              placeholder="Contoh: Menyebutkan minimal 3 dampak (skor 5); Solusi logis & terstruktur (skor 5)"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1e4e8c] focus:outline-none"
            />
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Batal
        </Button>
        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? 'Menyimpan...' : initialQuestion ? 'Simpan Perubahan Soal' : 'Tambah ke Bank Soal'}
        </Button>
      </div>
    </form>
  );
};
