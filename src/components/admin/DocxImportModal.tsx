import React, { useState } from 'react';
import { AlertTriangle, BookOpen, CheckCircle2, Download, FileText, Upload } from 'lucide-react';
import {
  DocxParseResult,
  downloadSampleExamDocx,
  parseDocxExamFile,
  ParsedDocxQuestionDraft,
  ParsedNarrativeDraft,
} from '../../lib/docxImporter';
import { QUESTION_TYPE_LABELS } from '../../types/database';
import { Button } from '../common/Button';
import { MathRenderer } from '../common/MathRenderer';
import { Modal } from '../common/Modal';
import { RichNarrativeRenderer } from '../common/RichNarrativeRenderer';

interface DocxImportModalProps {
  open: boolean;
  examId: string;
  examTitle: string;
  nextOrderIndex: number;
  onClose: () => void;
  onImport: (payload: {
    narratives: ParsedNarrativeDraft[];
    questions: ParsedDocxQuestionDraft[];
  }) => Promise<void>;
}

export const DocxImportModal: React.FC<DocxImportModalProps> = ({
  open,
  examId,
  examTitle,
  nextOrderIndex,
  onClose,
  onImport,
}) => {
  const [fileName, setFileName] = useState('');
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<DocxParseResult | null>(null);

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.docx')) {
      setErrorMsg('Pilih file dokumen Microsoft Word berformat .docx.');
      return;
    }

    setFileName(file.name);
    setParsing(true);
    setErrorMsg(null);
    setResult(null);

    try {
      const parsed = await parseDocxExamFile(file, examId, nextOrderIndex);
      setResult(parsed);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal membaca file .docx. Pastikan file tidak terkunci password.'
      );
    } finally {
      setParsing(false);
    }
  };

  const handleImportSubmit = async () => {
    if (!result) return;
    const narratives = result.narratives.map((n) => n.narrative);
    if (narratives.length === 0 && result.questions.length === 0) return;

    setImporting(true);
    setErrorMsg(null);
    try {
      await onImport({
        narratives,
        questions: result.questions,
      });
      setResult(null);
      setFileName('');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan hasil impor .docx.');
    } finally {
      setImporting(false);
    }
  };

  const totalCount = (result?.narratives.length || 0) + (result?.questions.length || 0);

  return (
    <Modal
      open={open}
      title={`Impor Soal & Wacana dari Word (.docx) — ${examTitle}`}
      maxWidthClass="max-w-4xl"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-2">
          <p className="font-semibold text-slate-900">
            Mendukung naskah soal Microsoft Word (.docx) beserta Stimulus/Wacana, Tabel Word, Gambar, serta Kunci Jawaban.
          </p>
          <ul className="list-disc pl-5 space-y-0.5 text-slate-600">
            <li>
              Awali blok bacaan dengan <span className="font-mono font-semibold text-slate-800">STIMULUS 1 ... — untuk soal 1–3</span> (atau <span className="font-mono font-semibold text-slate-800">WACANA 1 ...</span>) beserta tabel atau gambar di dalamnya.
            </li>
            <li>
              Tulis nomor soal (<span className="font-mono font-semibold text-slate-800">1.</span>, <span className="font-mono font-semibold text-slate-800">2.</span>) dan pilihan (<span className="font-mono font-semibold text-slate-800">A.</span>, <span className="font-mono font-semibold text-slate-800">B.</span>, <span className="font-mono font-semibold text-slate-800">C.</span>, <span className="font-mono font-semibold text-slate-800">D.</span>).
            </li>
            <li>
              Cantumkan <span className="font-mono font-semibold text-slate-800">Kunci: B</span> di bawah soal atau buat bagian <span className="font-mono font-semibold text-slate-800">KUNCI JAWABAN</span> di akhir dokumen.
            </li>
          </ul>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 bg-white p-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 rounded-lg bg-[#1e4e8c] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1a365d] cursor-pointer">
              <Upload className="h-4 w-4" />
              <span>{parsing ? 'Membaca Dokumen...' : 'Pilih File Word (.docx)'}</span>
              <input
                type="file"
                accept=".docx"
                className="hidden"
                disabled={parsing || importing}
                onChange={(e) => {
                  void handleFileChange(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
            {fileName && (
              <span className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                <FileText className="h-4 w-4 text-[#1e4e8c]" />
                {fileName}
              </span>
            )}
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void downloadSampleExamDocx()}
          >
            <Download className="h-3.5 w-3.5 text-[#1e4e8c]" />
            <span>Unduh Contoh Format (.docx)</span>
          </Button>
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {result && (
          <div className="space-y-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-800">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                <span>
                  Terdeteksi {result.narratives.length} Stimulus/Wacana · {result.questions.length} Butir Soal
                </span>
              </div>
              <span className="text-slate-500">Bobot default soal: 1</span>
            </div>

            {result.warnings.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                  <span>Catatan Impor:</span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5">
                  {result.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="max-h-96 overflow-y-auto space-y-3 pr-1">
              {result.narratives.map((item) => (
                <div
                  key={item.narrative.id}
                  className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200/80 pb-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#1a365d]">
                      <BookOpen className="h-4 w-4 text-[#1e4e8c]" />
                      <span>{item.narrative.title}</span>
                    </div>
                    {item.linkedQuestionNumbers.length > 0 && (
                      <span className="text-[11px] font-semibold text-[#1e4e8c] font-mono-tabular">
                        Tertaut ke Soal No. {item.linkedQuestionNumbers.join(', ')}
                      </span>
                    )}
                  </div>
                  {item.narrative.imageUrl && (
                    <img
                      src={item.narrative.imageUrl}
                      alt={item.narrative.title}
                      className="max-h-40 rounded border border-slate-200 object-contain"
                    />
                  )}
                  <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                    <RichNarrativeRenderer content={item.narrative.content} />
                  </div>
                </div>
              ))}

              {result.questions.map((q, idx) => (
                <div
                  key={q.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
                    <span className="font-bold text-[#1a365d]">
                      Soal #{idx + 1} · {QUESTION_TYPE_LABELS[q.type]} · Bobot {q.weight}
                      {q.narrativeId ? ' · Tertaut Wacana' : ''}
                    </span>
                    <span className="text-emerald-700 font-semibold font-mono-tabular">
                      {q.type === 'pg' || q.type === 'pg_kompleks'
                        ? `Kunci: ${q.correctOptionIds
                            .map((id) => {
                              const i = q.options.findIndex((o) => o.id === id);
                              return i >= 0 ? String.fromCharCode(65 + i) : '';
                            })
                            .filter(Boolean)
                            .join(', ')}`
                        : q.type === 'true_false'
                        ? `Kunci: ${q.correctOptionIds[0] === 'false' ? 'Salah' : 'Benar'}`
                        : q.essayKeywords.length > 0
                        ? `Kunci: ${q.essayKeywords.join(', ')}`
                        : 'Penilaian Guru'}
                    </span>
                  </div>
                  {q.imageUrl && (
                    <img
                      src={q.imageUrl}
                      alt={`Gambar soal ${idx + 1}`}
                      className="max-h-36 rounded border border-slate-200 object-contain"
                    />
                  )}
                  <div className="text-slate-900 text-xs">
                    <MathRenderer content={q.prompt} />
                  </div>
                  {(q.type === 'pg' || q.type === 'pg_kompleks') && q.options.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                      {q.options.map((opt, oIdx) => {
                        const isCorrect = q.correctOptionIds.includes(opt.id);
                        return (
                          <div
                            key={opt.id}
                            className={`rounded border px-2.5 py-1.5 ${
                              isCorrect
                                ? 'border-emerald-300 bg-emerald-50 font-semibold text-emerald-950'
                                : 'border-slate-200 bg-slate-50 text-slate-700'
                            }`}
                          >
                            {String.fromCharCode(65 + oIdx)}. {opt.text}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
          <Button type="button" variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={importing || parsing || !result || totalCount === 0}
            onClick={() => void handleImportSubmit()}
          >
            {importing
              ? 'Menyimpan ke Bank Soal...'
              : `Impor ${result?.narratives.length || 0} Wacana & ${result?.questions.length || 0} Soal`}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
