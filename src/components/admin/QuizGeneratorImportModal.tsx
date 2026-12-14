import React, { useMemo, useState } from 'react';
import { Download, FileCode2, Upload } from 'lucide-react';
import {
  ParsedQuestionDraft,
  parseQuizGeneratorContent,
  QUIZ_GENERATOR_SAMPLES,
  QuizSourceFormat,
} from '../../lib/quizImporters';
import { QUESTION_TYPE_LABELS } from '../../types/database';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';

interface QuizGeneratorImportModalProps {
  open: boolean;
  examId: string;
  examTitle: string;
  nextOrderIndex: number;
  onClose: () => void;
  onImport: (questions: ParsedQuestionDraft[]) => Promise<void>;
}

const FORMAT_OPTIONS: Array<{ value: QuizSourceFormat; label: string }> = [
  { value: 'auto', label: 'Deteksi Otomatis (Rekomendasi)' },
  { value: 'examview', label: 'ExamView (.txt / .xml)' },
  { value: 'blackboard', label: 'Blackboard Pool (.txt / QTI .xml)' },
  { value: 'moodle_xml', label: 'Moodle XML (.xml)' },
  { value: 'moodle_gift', label: 'Moodle GIFT (.gift / .txt)' },
  { value: 'aiken', label: 'Aiken Format (.txt)' },
];

export const QuizGeneratorImportModal: React.FC<QuizGeneratorImportModalProps> = ({
  open,
  examId,
  examTitle,
  nextOrderIndex,
  onClose,
  onImport,
}) => {
  const [format, setFormat] = useState<QuizSourceFormat>('auto');
  const [rawText, setRawText] = useState('');
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const parsed = useMemo(
    () => parseQuizGeneratorContent(rawText, format, examId, nextOrderIndex),
    [rawText, format, examId, nextOrderIndex]
  );

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    try {
      const content = await file.text();
      setRawText(content);
    } catch {
      setErrorMsg('Gagal membaca file teks/XML yang dipilih.');
    }
  };

  const handleDownloadSample = (sampleKey: Exclude<QuizSourceFormat, 'auto'>) => {
    const sample = QUIZ_GENERATOR_SAMPLES[sampleKey];
    const blob = new Blob([sample.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sample.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLoadSample = (sampleKey: Exclude<QuizSourceFormat, 'auto'>) => {
    setFormat(sampleKey);
    setRawText(QUIZ_GENERATOR_SAMPLES[sampleKey].content);
    setErrorMsg(null);
  };

  const handleSubmit = async () => {
    if (parsed.questions.length === 0) return;
    setImporting(true);
    setErrorMsg(null);
    try {
      await onImport(parsed.questions);
      setRawText('');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengimpor soal ke bank soal.');
    } finally {
      setImporting(false);
    }
  };

  const selectedSampleKey: Exclude<QuizSourceFormat, 'auto'> =
    format === 'auto' ? 'examview' : format;

  return (
    <Modal
      open={open}
      title={`Impor Quiz Generator — ${examTitle}`}
      maxWidthClass="max-w-4xl"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-2">
          <p className="font-semibold text-slate-900">
            Mendukung ekspor langsung dari ExamView, Blackboard, Moodle (XML &amp; GIFT), serta Aiken.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-500 font-medium">Muat contoh format:</span>
            {(['examview', 'blackboard', 'moodle_xml', 'moodle_gift', 'aiken'] as const).map(
              (key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleLoadSample(key)}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#1e4e8c] hover:bg-blue-50 cursor-pointer"
                >
                  {key === 'examview'
                    ? 'ExamView'
                    : key === 'blackboard'
                    ? 'Blackboard'
                    : key === 'moodle_xml'
                    ? 'Moodle XML'
                    : key === 'moodle_gift'
                    ? 'Moodle GIFT'
                    : 'Aiken'}
                </button>
              )
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Format Sumber Soal
            </label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as QuizSourceFormat)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              {FORMAT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e4e8c] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1a365d] cursor-pointer whitespace-nowrap">
              <Upload className="h-3.5 w-3.5" />
              <span>Pilih File (.txt / .xml / .gift)</span>
              <input
                type="file"
                accept=".txt,.xml,.gift,.qti,.csv,.tsv"
                className="hidden"
                onChange={(e) => {
                  void handleFileUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => handleDownloadSample(selectedSampleKey)}
            >
              <Download className="h-3.5 w-3.5" />
              Unduh Contoh
            </Button>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Atau Tempel Konten Soal Secara Langsung
          </label>
          <textarea
            rows={7}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              setErrorMsg(null);
            }}
            placeholder="Tempel teks ekspor dari ExamView, Blackboard Pool, Moodle XML, GIFT, atau Aiken di sini..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
          />
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {rawText.trim().length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-800">
                <FileCode2 className="h-4 w-4 text-[#1e4e8c]" />
                <span>
                  Pratinjau Hasil Parsing · Format:{' '}
                  <span className="uppercase font-mono">{parsed.detectedFormat}</span>
                </span>
              </div>
              <span className="font-mono-tabular font-bold text-emerald-700">
                {parsed.questions.length} soal siap diimpor
              </span>
            </div>

            {parsed.warnings.length > 0 && (
              <div className="px-4 py-3 text-xs text-amber-800 bg-amber-50 border-b border-amber-200">
                {parsed.warnings.join(' ')}
              </div>
            )}

            {parsed.questions.length > 0 && (
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-200">
                {parsed.questions.map((q, idx) => (
                  <div key={q.id} className="px-4 py-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#1a365d]">
                        #{idx + 1} · {QUESTION_TYPE_LABELS[q.type]}
                      </span>
                      <span className="text-slate-500 font-mono-tabular">
                        {q.type === 'matching'
                          ? `${q.matchingPairs?.length || 0} pasangan`
                          : q.type === 'fill_in_blank' || q.type === 'esai'
                          ? `${q.essayKeywords.length} kata kunci`
                          : `${q.options.length} opsi`}
                      </span>
                    </div>
                    <p className="text-slate-800 line-clamp-2">{q.prompt}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
          <Button type="button" variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={importing || parsed.questions.length === 0}
            onClick={handleSubmit}
          >
            {importing
              ? 'Mengimpor Soal...'
              : `Impor ${parsed.questions.length} Soal ke Bank Soal`}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
