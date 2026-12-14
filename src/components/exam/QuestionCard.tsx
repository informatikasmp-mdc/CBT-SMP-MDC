import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, CheckCircle2, ImageOff, XCircle } from 'lucide-react';
import {
  AnswerValue,
  FontSizeOption,
  PackageQuestion,
  QUESTION_TYPE_LABELS,
} from '../../types/database';
import { MathRenderer } from '../common/MathRenderer';

interface QuestionCardProps {
  question: PackageQuestion;
  questionNumber: number;
  totalQuestions: number;
  answer: AnswerValue | undefined;
  fontSize: FontSizeOption;
  disabled?: boolean;
  onAnswerChange: (value: AnswerValue) => void;
}

const fontClassMap: Record<FontSizeOption, string> = {
  small: 'text-sm',
  medium: 'text-base',
  large: 'text-lg',
};

const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

function stripMathMarkersForSelect(text: string): string {
  return text
    .replace(/\$\$/g, '')
    .replace(/\$/g, '')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '($1)/($2)')
    .replace(/\\cdot/g, '·')
    .replace(/\\Omega/g, 'Ω')
    .trim();
}

export const QuestionCard: React.FC<QuestionCardProps> = ({
  question,
  questionNumber,
  totalQuestions,
  answer,
  fontSize,
  disabled = false,
  onAnswerChange,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const typeLabel = QUESTION_TYPE_LABELS[question.type] || 'Soal';

  const selectedArray = Array.isArray(answer)
    ? answer
    : typeof answer === 'string' && answer
    ? [answer]
    : [];

  // Parse inline blanks (___ or [[blank]]) for fill_in_blank
  const blankSegments = useMemo(() => {
    if (question.type !== 'fill_in_blank') return [];
    const parts = question.prompt.split(/(\[\[blank\]\]|_{3,})/g);
    let blankIdx = 0;
    return parts.map((part) => {
      if (part === '[[blank]]' || /^_{3,}$/.test(part)) {
        const idx = blankIdx++;
        return { isBlank: true as const, blankIndex: idx };
      }
      return { isBlank: false as const, text: part };
    });
  }, [question.type, question.prompt]);

  const blankCount = useMemo(
    () => blankSegments.filter((s) => s.isBlank).length,
    [blankSegments]
  );

  // Current ordering array (defaults to shuffled question.options order)
  const orderedOptionIds = useMemo(() => {
    if (question.type !== 'ordering') return [];
    if (Array.isArray(answer) && answer.length === question.options.length) {
      return answer;
    }
    return question.options.map((o) => o.id);
  }, [question.type, question.options, answer]);

  const handleToggleComplex = (optId: string) => {
    if (disabled) return;
    const exists = selectedArray.includes(optId);
    const next = exists
      ? selectedArray.filter((id) => id !== optId)
      : [...selectedArray, optId];
    onAnswerChange(next);
  };

  const handleBlankChange = (idx: number, val: string) => {
    if (disabled) return;
    const total = Math.max(1, blankCount);
    const current = Array.isArray(answer) ? [...answer] : Array(total).fill('');
    while (current.length < total) current.push('');
    current[idx] = val;
    onAnswerChange(current);
  };

  const handleMatchChange = (pairId: string, selectedRightId: string) => {
    if (disabled) return;
    const currentMap: Record<string, string> =
      answer && typeof answer === 'object' && !Array.isArray(answer)
        ? { ...answer }
        : {};
    if (selectedRightId) {
      currentMap[pairId] = selectedRightId;
    } else {
      delete currentMap[pairId];
    }
    onAnswerChange(currentMap);
  };

  const handleMoveOrdering = (index: number, direction: -1 | 1) => {
    if (disabled) return;
    const target = index + direction;
    if (target < 0 || target >= orderedOptionIds.length) return;
    const next = [...orderedOptionIds];
    [next[index], next[target]] = [next[target], next[index]];
    onAnswerChange(next);
  };

  return (
    <section
      aria-label={`Soal Nomor ${questionNumber}`}
      className="flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden lg:h-full"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-bold text-[#1a365d] font-mono-tabular">
            Soal No. {questionNumber}
          </span>
          <span className="text-slate-400" aria-hidden="true">
            /
          </span>
          <span className="text-slate-500 font-mono-tabular">{totalQuestions}</span>
        </div>
        <span className="text-xs font-medium text-slate-600">
          {typeLabel} · Bobot {question.weight}
        </span>
      </div>

      <div className={`flex-1 overflow-y-auto cbt-scroll p-6 space-y-6 ${fontClassMap[fontSize]}`}>
        {question.imageUrl && !imgFailed ? (
          <figure className="rounded-lg border border-slate-200 bg-slate-50 p-2">
            <img
              src={question.imageUrl}
              alt={`Ilustrasi Soal ${questionNumber}`}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="mx-auto max-h-72 w-auto rounded object-contain"
            />
          </figure>
        ) : question.imageUrl && imgFailed ? (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
            <ImageOff className="h-4 w-4 shrink-0" />
            <span>Gambar soal tidak dapat dimuat.</span>
          </div>
        ) : null}

        {/* Prompt rendering: special inline inputs for fill_in_blank if markers present */}
        {question.type === 'fill_in_blank' && blankCount > 0 ? (
          <div className="space-y-4">
            <div className="text-slate-900 leading-loose">
              {blankSegments.map((seg, idx) =>
                seg.isBlank ? (
                  <input
                    key={`blank-${seg.blankIndex}`}
                    type="text"
                    disabled={disabled}
                    value={
                      Array.isArray(answer) ? answer[seg.blankIndex] ?? '' : ''
                    }
                    onChange={(e) => handleBlankChange(seg.blankIndex, e.target.value)}
                    placeholder={`Isian ${seg.blankIndex + 1}`}
                    style={{ userSelect: 'text' }}
                    aria-label={`Isian nomor ${seg.blankIndex + 1}`}
                    className="mx-1.5 my-1 inline-block w-44 rounded-lg border-2 border-[#2b6cb0]/50 bg-blue-50/40 px-3 py-1 text-sm font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-[#1e4e8c] focus:bg-white focus:outline-none"
                  />
                ) : (
                  <span key={`txt-${idx}`} className="inline">
                    <MathRenderer content={seg.text} className="inline" />
                  </span>
                )
              )}
            </div>
            <p className="text-xs text-slate-500">
              Ketik jawaban yang tepat pada setiap kotak isian di atas.
            </p>
          </div>
        ) : (
          <div className="text-slate-900">
            <MathRenderer content={question.prompt} />
          </div>
        )}

        {/* Fallback single input if fill_in_blank has no ___ marker */}
        {question.type === 'fill_in_blank' && blankCount === 0 && (
          <div className="space-y-2">
            <label
              htmlFor={`fib-${question.id}`}
              className="block text-xs font-semibold text-slate-600"
            >
              Jawaban Isian Singkat
            </label>
            <input
              id={`fib-${question.id}`}
              type="text"
              disabled={disabled}
              value={Array.isArray(answer) ? answer[0] ?? '' : ''}
              onChange={(e) => handleBlankChange(0, e.target.value)}
              placeholder="Ketik jawaban singkat Anda..."
              style={{ userSelect: 'text' }}
              className="w-full max-w-md rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 focus:border-[#1e4e8c] focus:outline-none focus:ring-2 focus:ring-[#2b6cb0]/25"
            />
          </div>
        )}

        {/* Pilihan Ganda */}
        {question.type === 'pg' && (
          <div className="space-y-2.5" role="radiogroup" aria-label="Pilihan jawaban">
            {question.options.map((opt, idx) => {
              const letter = optionLetters[idx] || String(idx + 1);
              const selected = answer === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={disabled}
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onAnswerChange(opt.id)}
                  className={`w-full flex items-start gap-3.5 rounded-lg border p-3.5 text-left transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2b6cb0] ${
                    selected
                      ? 'border-[#1e4e8c] bg-blue-50/75 text-slate-950'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold font-mono-tabular ${
                      selected
                        ? 'border-[#1e4e8c] bg-[#1e4e8c] text-white'
                        : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    {letter}
                  </span>
                  <div className="flex-1 pt-0.5">
                    <MathRenderer content={opt.text} />
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* True / False */}
        {question.type === 'true_false' && (
          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
            role="radiogroup"
            aria-label="Pilihan Benar atau Salah"
          >
            {[
              { id: 'true', label: 'Benar', icon: <CheckCircle2 className="h-5 w-5" /> },
              { id: 'false', label: 'Salah', icon: <XCircle className="h-5 w-5" /> },
            ].map((item) => {
              const selected = answer === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled}
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onAnswerChange(item.id)}
                  className={`flex items-center justify-center gap-2.5 rounded-xl border p-4 font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2b6cb0] ${
                    selected
                      ? 'border-[#1e4e8c] bg-blue-50 text-[#1a365d]'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Pilihan Ganda Kompleks */}
        {question.type === 'pg_kompleks' && (
          <div className="space-y-2.5" role="group" aria-label="Pilihan jawaban ganda kompleks">
            <p className="text-xs font-medium text-slate-500">
              Pilih lebih dari satu jawaban yang benar.
            </p>
            {question.options.map((opt, idx) => {
              const letter = optionLetters[idx] || String(idx + 1);
              const selected = selectedArray.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={disabled}
                  role="checkbox"
                  aria-checked={selected}
                  onClick={() => handleToggleComplex(opt.id)}
                  className={`w-full flex items-start gap-3.5 rounded-lg border p-3.5 text-left transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2b6cb0] ${
                    selected
                      ? 'border-[#1e4e8c] bg-blue-50/75 text-slate-950'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border text-xs font-bold ${
                      selected
                        ? 'border-[#1e4e8c] bg-[#1e4e8c] text-white'
                        : 'border-slate-300 bg-white text-slate-500'
                    }`}
                  >
                    {selected ? <Check className="h-3.5 w-3.5" /> : letter}
                  </span>
                  <div className="flex-1 pt-0.5">
                    <MathRenderer content={opt.text} />
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Mix & Match (Menjodohkan) */}
        {question.type === 'matching' && question.matchingPairs && (
          <div className="space-y-3">
            <p className="text-xs font-medium text-slate-500">
              Pilih pasangan yang sesuai di kolom kanan untuk setiap pernyataan di kolom kiri.
            </p>
            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 overflow-hidden">
              {question.matchingPairs.map((pair, idx) => {
                const matchMap =
                  answer && typeof answer === 'object' && !Array.isArray(answer)
                    ? answer
                    : {};
                const selectedRightId = matchMap[pair.id] || '';
                const selectedRightObj = question.options.find(
                  (o) => o.id === selectedRightId
                );

                return (
                  <div
                    key={pair.id}
                    className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-white p-3.5 items-center"
                  >
                    <div className="md:col-span-6 flex items-start gap-2.5">
                      <span className="font-mono-tabular text-xs font-bold text-slate-500 pt-0.5">
                        {idx + 1}.
                      </span>
                      <div className="text-slate-900 font-medium">
                        <MathRenderer content={pair.left} />
                      </div>
                    </div>

                    <div className="md:col-span-6 space-y-1.5">
                      <select
                        disabled={disabled}
                        value={selectedRightId}
                        onChange={(e) => handleMatchChange(pair.id, e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-[#1e4e8c] focus:bg-white focus:outline-none"
                      >
                        <option value="">-- Pilih Pasangan --</option>
                        {question.options.map((opt, optIdx) => (
                          <option key={opt.id} value={opt.id}>
                            {optionLetters[optIdx] || optIdx + 1}.{' '}
                            {stripMathMarkersForSelect(opt.text)}
                          </option>
                        ))}
                      </select>
                      {selectedRightObj && selectedRightObj.text.includes('$') && (
                        <div className="rounded bg-blue-50/70 px-2.5 py-1 text-xs text-[#1a365d]">
                          <MathRenderer content={selectedRightObj.text} />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Ordering (Pengurutan) */}
        {question.type === 'ordering' && (
          <div className="space-y-2.5">
            <p className="text-xs font-medium text-slate-500">
              Gunakan tombol panah naik/turun untuk menyusun urutan yang paling tepat dari atas ke
              bawah.
            </p>
            <div className="space-y-2">
              {orderedOptionIds.map((optId, idx) => {
                const opt = question.options.find((o) => o.id === optId);
                if (!opt) return null;
                return (
                  <div
                    key={opt.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#1e4e8c] text-white text-xs font-bold font-mono-tabular">
                        {idx + 1}
                      </span>
                      <div className="text-slate-900">
                        <MathRenderer content={opt.text} />
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={disabled || idx === 0}
                        onClick={() => handleMoveOrdering(idx, -1)}
                        aria-label={`Geser item ${idx + 1} ke atas`}
                        className="rounded border border-slate-300 bg-slate-50 p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={disabled || idx === orderedOptionIds.length - 1}
                        onClick={() => handleMoveOrdering(idx, 1)}
                        aria-label={`Geser item ${idx + 1} ke bawah`}
                        className="rounded border border-slate-300 bg-slate-50 p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                      >
                        <ArrowDown className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Esai Singkat */}
        {question.type === 'esai' && (
          <div className="space-y-2">
            <label
              htmlFor={`essay-${question.id}`}
              className="block text-xs font-semibold text-slate-600"
            >
              Jawaban Esai Singkat
            </label>
            <textarea
              id={`essay-${question.id}`}
              rows={5}
              disabled={disabled}
              value={typeof answer === 'string' ? answer : ''}
              onChange={(e) => onAnswerChange(e.target.value)}
              placeholder="Ketik jawaban singkat dan jelas di sini..."
              style={{ userSelect: 'text' }}
              className="w-full rounded-lg border border-slate-300 bg-white p-3.5 text-slate-900 placeholder:text-slate-400 focus:border-[#1e4e8c] focus:outline-none focus:ring-2 focus:ring-[#2b6cb0]/25"
            />
          </div>
        )}

        {/* Esai Uraian Panjang (Dinilai Manual Guru) */}
        {question.type === 'esai_uraian' && (() => {
          const textVal = typeof answer === 'string' ? answer : '';
          const wordCount = textVal.trim() ? textVal.trim().split(/\s+/).length : 0;
          return (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor={`essay-long-${question.id}`}
                  className="block text-xs font-semibold text-[#1a365d]"
                >
                  Jawaban Esai Uraian Panjang (Dinilai Manual oleh Guru)
                </label>
                <span className="text-[11px] font-mono-tabular text-slate-500">
                  {wordCount} kata · {textVal.length} karakter
                </span>
              </div>
              <textarea
                id={`essay-long-${question.id}`}
                rows={10}
                disabled={disabled}
                value={textVal}
                onChange={(e) => onAnswerChange(e.target.value)}
                placeholder="Tuliskan uraian jawaban lengkap, argumentasi, atau langkah penyelesaian soal di sini..."
                style={{ userSelect: 'text' }}
                className="w-full rounded-xl border border-slate-300 bg-white p-4 text-slate-900 leading-relaxed placeholder:text-slate-400 focus:border-[#1e4e8c] focus:outline-none focus:ring-2 focus:ring-[#2b6cb0]/25"
              />
              <p className="text-xs text-slate-500">
                Jawaban uraian akan diperiksa dan diberi nilai secara manual oleh guru setelah ujian
                selesai.
              </p>
            </div>
          );
        })()}
      </div>
    </section>
  );
};
