import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { generateId } from '../../lib/crypto';
import {
  downloadStudentSpreadsheetTemplate,
  parseStudentSpreadsheet,
} from '../../lib/studentSpreadsheet';
import {
  Exam,
  ExamSession,
  ItemAnalysisRow,
  Question,
  QuestionType,
} from '../../types/database';
import { Button } from '../common/Button';

interface ExcelImporterProps {
  selectedExam: Exam | null;
  questions: Question[];
  sessions: ExamSession[];
  itemAnalysis: ItemAnalysisRow[];
  onImportStudents: (
    rows: Array<{
      nisn: string;
      name: string;
      gradeLevel: string;
      className: string;
      password: string;
    }>
  ) => Promise<void>;
  onImportQuestions: (
    rows: Array<Omit<Question, 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
}

export const ExcelImporter: React.FC<ExcelImporterProps> = ({
  selectedExam,
  questions,
  sessions,
  itemAnalysis,
  onImportStudents,
  onImportQuestions,
}) => {
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleDownloadStudentTemplate = () => {
    downloadStudentSpreadsheetTemplate();
  };

  const handleDownloadQuestionTemplate = () => {
    const sample = [
      {
        Tipe: 'pg',
        Pertanyaan: 'Hitung hasil dari $$\\int_0^2 3x^2 dx$$',
        Opsi_A: '$$8$$',
        Opsi_B: '$$6$$',
        Opsi_C: '$$4$$',
        Opsi_D: '$$12$$',
        Kunci: 'A',
        Bobot: 1,
      },
      {
        Tipe: 'pg_kompleks',
        Pertanyaan: 'Pilih bilangan prima di bawah ini:',
        Opsi_A: '2',
        Opsi_B: '3',
        Opsi_C: '4',
        Opsi_D: '9',
        Kunci: 'A,B',
        Bobot: 1,
      },
      {
        Tipe: 'true_false',
        Pertanyaan: 'Air murni mendidih pada suhu 100 derajat Celcius pada tekanan 1 atm.',
        Opsi_A: '',
        Opsi_B: '',
        Opsi_C: '',
        Opsi_D: '',
        Kunci: 'Benar',
        Bobot: 1,
      },
      {
        Tipe: 'fill_in_blank',
        Pertanyaan: 'Rumus kimia asam sulfat adalah ___ dan air adalah ___.',
        Opsi_A: '',
        Opsi_B: '',
        Opsi_C: '',
        Opsi_D: '',
        Kunci: 'H2SO4; H2O',
        Bobot: 1,
      },
      {
        Tipe: 'matching',
        Pertanyaan: 'Pasangkan besaran fisika berikut dengan satuan SI-nya:',
        Opsi_A: 'Arus Listrik::Ampere',
        Opsi_B: 'Tegangan::Volt',
        Opsi_C: 'Hambatan::Ohm',
        Opsi_D: 'Daya::Watt',
        Kunci: '',
        Bobot: 1,
      },
      {
        Tipe: 'ordering',
        Pertanyaan: 'Urutkan tahapan pembelahan sel mitosis dari awal hingga akhir:',
        Opsi_A: 'Profase',
        Opsi_B: 'Metafase',
        Opsi_C: 'Anafase',
        Opsi_D: 'Telofase',
        Kunci: '',
        Bobot: 1,
      },
      {
        Tipe: 'esai_uraian',
        Pertanyaan: 'Jelaskan secara rinci dampak pemanasan global terhadap ekosistem laut dan cara pencegahannya!',
        Opsi_A: '',
        Opsi_B: '',
        Opsi_C: '',
        Opsi_D: '',
        Kunci: 'rubrik: keseimbangan terumbu karang; pengurangan emisi karbon',
        Bobot: 10,
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BankSoal');
    XLSX.writeFile(wb, 'Template_Impor_Soal_CBT.xlsx');
  };

  const handleImportStudentFile = async (file: File | undefined) => {
    if (!file) return;
    setBusyMessage('Mengimpor data peserta...');
    setFeedback(null);
    try {
      const result = await parseStudentSpreadsheet(file);
      await onImportStudents(result.rows);
      const skipNote =
        result.skippedCount > 0
          ? ` (${result.skippedCount} baris tidak lengkap dilewati)`
          : '';
      setFeedback(`Berhasil mengimpor ${result.rows.length} data peserta ujian${skipNote}.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal membaca file Excel peserta.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleImportQuestionFile = async (file: File | undefined) => {
    if (!file) return;
    if (!selectedExam) {
      setFeedback('Pilih jadwal ujian terlebih dahulu sebelum mengimpor soal.');
      return;
    }
    setBusyMessage('Mengimpor soal ke Bank Soal...');
    setFeedback(null);
    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer);
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);

      const startIndex = questions.length + 1;
      const parsed: Array<Omit<Question, 'createdAt' | 'updatedAt'>> = raw
        .map((r, idx) => {
          const rawType = String(r.Tipe ?? r.tipe ?? 'pg').toLowerCase().trim();
          let type: QuestionType = 'pg';
          if (rawType === 'pg_kompleks' || rawType === 'ma') type = 'pg_kompleks';
          else if (rawType === 'true_false' || rawType === 'benar_salah' || rawType === 'tf') {
            type = 'true_false';
          } else if (rawType === 'fill_in_blank' || rawType === 'isian' || rawType === 'fib') {
            type = 'fill_in_blank';
          } else if (rawType === 'matching' || rawType === 'menjodohkan' || rawType === 'mix_match') {
            type = 'matching';
          } else if (rawType === 'ordering' || rawType === 'urut' || rawType === 'pengurutan') {
            type = 'ordering';
          } else if (
            rawType === 'esai_uraian' ||
            rawType === 'uraian_panjang' ||
            rawType === 'essay_long' ||
            rawType === 'uraian'
          ) {
            type = 'esai_uraian';
          } else if (rawType === 'esai' || rawType === 'essay') {
            type = 'esai';
          }

          const rawOptions = [
            { id: 'opt_a', text: String(r.Opsi_A ?? '').trim() },
            { id: 'opt_b', text: String(r.Opsi_B ?? '').trim() },
            { id: 'opt_c', text: String(r.Opsi_C ?? '').trim() },
            { id: 'opt_d', text: String(r.Opsi_D ?? '').trim() },
            { id: 'opt_e', text: String(r.Opsi_E ?? '').trim() },
          ].filter((o) => o.text.length > 0);

          const rawKeyStr = String(r.Kunci ?? '').trim();
          const letterToId: Record<string, string> = {
            A: 'opt_a',
            B: 'opt_b',
            C: 'opt_c',
            D: 'opt_d',
            E: 'opt_e',
          };

          if (type === 'true_false') {
            const lower = rawKeyStr.toLowerCase();
            const isFalse = lower === 'salah' || lower === 'false' || lower === 'f' || lower === 'b';
            return {
              id: generateId('q'),
              examId: selectedExam.id,
              narrativeId: '',
              orderIndex: startIndex + idx,
              type,
              prompt: String(r.Pertanyaan ?? '').trim(),
              imageUrl: '',
              options: [
                { id: 'true', text: 'Benar' },
                { id: 'false', text: 'Salah' },
              ],
              correctOptionIds: [isFalse ? 'false' : 'true'],
              essayKeywords: [],
              matchingPairs: [],
              weight: Number(r.Bobot ?? 1) || 1,
            };
          }

          if (type === 'fill_in_blank') {
            const blanks = rawKeyStr
              .split(';')
              .map((k) => k.trim())
              .filter(Boolean);
            return {
              id: generateId('q'),
              examId: selectedExam.id,
              narrativeId: '',
              orderIndex: startIndex + idx,
              type,
              prompt: String(r.Pertanyaan ?? '').trim(),
              imageUrl: '',
              options: [],
              correctOptionIds: [],
              essayKeywords: blanks.length > 0 ? blanks : ['jawaban'],
              matchingPairs: [],
              weight: Number(r.Bobot ?? 1) || 1,
            };
          }

          if (type === 'matching') {
            const pairs = rawOptions
              .map((o, pIdx) => {
                const sep = o.text.includes('::') ? '::' : o.text.includes('->') ? '->' : '=';
                const [left, right] = o.text.split(sep).map((s) => s.trim());
                if (!left || !right) return null;
                return { id: `pair_${pIdx + 1}`, left, right };
              })
              .filter((p): p is { id: string; left: string; right: string } => Boolean(p));
            return {
              id: generateId('q'),
              examId: selectedExam.id,
              narrativeId: '',
              orderIndex: startIndex + idx,
              type,
              prompt: String(r.Pertanyaan ?? '').trim(),
              imageUrl: '',
              options: [],
              correctOptionIds: [],
              essayKeywords: [],
              matchingPairs: pairs,
              weight: Number(r.Bobot ?? 1) || 1,
            };
          }

          if (type === 'ordering') {
            return {
              id: generateId('q'),
              examId: selectedExam.id,
              narrativeId: '',
              orderIndex: startIndex + idx,
              type,
              prompt: String(r.Pertanyaan ?? '').trim(),
              imageUrl: '',
              options: rawOptions,
              correctOptionIds: rawOptions.map((o) => o.id),
              essayKeywords: [],
              matchingPairs: [],
              weight: Number(r.Bobot ?? 1) || 1,
            };
          }

          const kunciRaw = (rawKeyStr || 'A')
            .toUpperCase()
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean);

          const isEssayType = type === 'esai' || type === 'esai_uraian';
          return {
            id: generateId('q'),
            examId: selectedExam.id,
            narrativeId: '',
            orderIndex: startIndex + idx,
            type,
            prompt: String(r.Pertanyaan ?? '').trim(),
            imageUrl: '',
            options: isEssayType ? [] : rawOptions,
            correctOptionIds: isEssayType
              ? []
              : kunciRaw.map((k) => letterToId[k] || 'opt_a'),
            essayKeywords: isEssayType
              ? rawKeyStr
                  .split(/[,;]/)
                  .map((k) => k.trim())
                  .filter(Boolean)
              : [],
            matchingPairs: [],
            weight: Number(r.Bobot ?? 1) || 1,
          };
        })
        .filter((q) => q.prompt.length > 0);

      if (parsed.length === 0) {
        throw new Error('Tidak ditemukan soal valid pada file Excel.');
      }

      await onImportQuestions(parsed);
      setFeedback(`Berhasil mengimpor ${parsed.length} soal ke ujian ${selectedExam.title}.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Gagal membaca file Excel soal.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleExportResults = () => {
    const wb = XLSX.utils.book_new();

    const kkm = selectedExam?.kkm ?? 75;
    const resultsRows = sessions.map((s) => ({
      NISN: s.nisn,
      Nama_Peserta: s.studentName,
      Kelas: s.className,
      Mata_Pelajaran: s.subject,
      Status: s.status,
      Status_Penilaian:
        s.gradingStatus === 'graded' ? 'Sudah Dinilai' : 'Menunggu Koreksi Guru',
      Pelanggaran: s.violationCount,
      Terjawab: `${s.answeredCount}/${s.totalQuestions}`,
      Benar: s.correctCount,
      KKM: kkm,
      Ketuntasan:
        s.gradingStatus !== 'graded'
          ? 'Belum Dirilis'
          : s.score >= kkm
          ? 'Tuntas'
          : 'Di Bawah KKM',
      Nilai_Akhir: s.score,
    }));

    const wsResults = XLSX.utils.json_to_sheet(
      resultsRows.length
        ? resultsRows
        : [{ Keterangan: 'Belum ada sesi ujian yang tercatat' }]
    );
    XLSX.utils.book_append_sheet(wb, wsResults, 'Rekap Nilai');

    const analysisRows = itemAnalysis.map((row) => ({
      No_Soal: row.orderIndex,
      Tipe: row.type,
      Cuplikan_Soal: row.promptSnippet,
      Total_Menjawab: row.totalAttempts,
      Jumlah_Benar: row.correctCount,
      Persentase_Benar: `${row.accuracyPercent}%`,
      Tingkat_Kesukaran: row.difficultyLabel,
    }));

    const wsAnalysis = XLSX.utils.json_to_sheet(
      analysisRows.length
        ? analysisRows
        : [{ Keterangan: 'Pilih ujian untuk melihat analisis butir soal' }]
    );
    XLSX.utils.book_append_sheet(wb, wsAnalysis, 'Analisis Butir');

    const filename = selectedExam
      ? `Rekap_CBT_${selectedExam.subject.replace(/\s+/g, '_')}.xlsx`
      : 'Rekap_CBT_Semua_Ujian.xlsx';
    XLSX.writeFile(wb, filename);
  };

  return (
    <div className="space-y-4">
      {feedback && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-medium text-[#1a365d]">
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Import Students */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
            <FileSpreadsheet className="h-4 w-4 text-[#1e4e8c]" />
            <span>Impor Data Peserta (.xlsx)</span>
          </div>
          <p className="text-xs text-slate-600">
            Unggah daftar NISN, Nama, Jenjang, Kelas, dan Password siswa secara massal.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e4e8c] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1a365d] cursor-pointer">
              <Upload className="h-3.5 w-3.5" />
              <span>{busyMessage ? 'Memproses...' : 'Pilih Excel Siswa'}</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  void handleImportStudentFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
            <Button size="sm" variant="secondary" onClick={handleDownloadStudentTemplate}>
              Unduh Format
            </Button>
          </div>
        </div>

        {/* Import Questions */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
            <FileSpreadsheet className="h-4 w-4 text-[#1e4e8c]" />
            <span>Impor Bank Soal (.xlsx)</span>
          </div>
          <p className="text-xs text-slate-600">
            Impor soal PG, PG Kompleks, Benar/Salah, Isian Rumpang, Menjodohkan, Pengurutan, dan
            Esai ke ujian terpilih.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e4e8c] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1a365d] cursor-pointer">
              <Upload className="h-3.5 w-3.5" />
              <span>Pilih Excel Soal</span>
              <input
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={(e) => void handleImportQuestionFile(e.target.files?.[0])}
              />
            </label>
            <Button size="sm" variant="secondary" onClick={handleDownloadQuestionTemplate}>
              Template
            </Button>
          </div>
        </div>

        {/* Export Results */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
            <Download className="h-4 w-4 text-emerald-700" />
            <span>Ekspor Nilai &amp; Analisis (.xlsx)</span>
          </div>
          <p className="text-xs text-slate-600">
            Unduh rekap nilai otomatis peserta dan tingkat kesukaran setiap butir soal.
          </p>
          <div className="pt-1">
            <Button size="sm" variant="primary" onClick={handleExportResults}>
              <Download className="h-3.5 w-3.5" />
              Unduh Rekap Excel
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
