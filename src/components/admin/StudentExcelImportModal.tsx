import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import {
  downloadStudentSpreadsheetTemplate,
  parseStudentSpreadsheet,
  StudentSpreadsheetParseResult,
} from '../../lib/studentSpreadsheet';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';

interface StudentExcelImportModalProps {
  open: boolean;
  existingNisns: string[];
  onClose: () => void;
  onImport: (
    rows: StudentSpreadsheetParseResult['rows'],
    onProgress: (processed: number, total: number) => void
  ) => Promise<void>;
}

export const StudentExcelImportModal: React.FC<StudentExcelImportModalProps> = ({
  open,
  existingNisns,
  onClose,
  onImport,
}) => {
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [parsed, setParsed] = useState<StudentSpreadsheetParseResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ processed: number; total: number } | null>(null);

  const existingSet = useMemo(() => new Set(existingNisns), [existingNisns]);

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setSelectedFileName(file.name);
    setParseError(null);
    setParsed(null);
    try {
      const result = await parseStudentSpreadsheet(file);
      setParsed(result);
    } catch (err) {
      setParseError(
        err instanceof Error
          ? err.message
          : 'Gagal membaca file spreadsheet. Pastikan format file benar (.xlsx, .xls, atau .csv).'
      );
    }
  };

  const handleResetAndClose = () => {
    if (importing) return;
    setSelectedFileName('');
    setParsed(null);
    setParseError(null);
    setProgress(null);
    onClose();
  };

  const handleSubmit = async () => {
    if (!parsed || parsed.rows.length === 0) return;
    setImporting(true);
    setParseError(null);
    setProgress({ processed: 0, total: parsed.rows.length });
    try {
      await onImport(parsed.rows, (processed, total) => {
        setProgress({ processed, total });
      });
      setSelectedFileName('');
      setParsed(null);
      setProgress(null);
      onClose();
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'Gagal menyimpan data peserta ke database.'
      );
    } finally {
      setImporting(false);
    }
  };

  const updateCount = parsed
    ? parsed.rows.filter((r) => existingSet.has(r.nisn)).length
    : 0;
  const newCount = parsed ? parsed.rows.length - updateCount : 0;

  return (
    <Modal
      open={open}
      title="Impor Data Peserta dari Spreadsheet (.xlsx / .csv)"
      maxWidthClass="max-w-4xl"
      onClose={handleResetAndClose}
    >
      <div className="space-y-4">
        {/* Step 1: Download Template */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                1. Unduh Format Spreadsheet Resmi
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Gunakan file template Excel ini agar struktur kolom terbaca otomatis beserta
                lembar petunjuk pengisian.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={downloadStudentSpreadsheetTemplate}
            >
              <Download className="h-3.5 w-3.5 text-[#1e4e8c]" />
              <span>Unduh Format Excel (.xlsx)</span>
            </Button>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-100 text-slate-700 font-semibold">
                <tr>
                  <th className="px-3 py-2">NISN</th>
                  <th className="px-3 py-2">Nama_Lengkap</th>
                  <th className="px-3 py-2">Jenjang</th>
                  <th className="px-3 py-2">Kelas</th>
                  <th className="px-3 py-2">Password</th>
                </tr>
              </thead>
              <tbody className="text-slate-600 divide-y divide-slate-100">
                <tr>
                  <td className="px-3 py-1.5 font-mono-tabular">0089911001</td>
                  <td className="px-3 py-1.5">Nadia Kartika</td>
                  <td className="px-3 py-1.5">XII IPA</td>
                  <td className="px-3 py-1.5">XII IPA 1</td>
                  <td className="px-3 py-1.5 font-mono-tabular">siswa123</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Step 2: Upload Excel */}
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center space-y-2.5">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-blue-50 text-[#1e4e8c]">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900">
              2. Pilih File Excel Data Peserta
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Mendukung format <span className="font-mono">.xlsx</span>,{' '}
              <span className="font-mono">.xls</span>, dan <span className="font-mono">.csv</span>.
              {selectedFileName && (
                <span className="ml-1.5 font-semibold text-[#1e4e8c]">
                  Dipilih: {selectedFileName}
                </span>
              )}
            </p>
          </div>
          <div>
            <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e4e8c] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1a365d] cursor-pointer whitespace-nowrap">
              <Upload className="h-3.5 w-3.5" />
              <span>{selectedFileName ? 'Ganti File Excel' : 'Pilih File Spreadsheet'}</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                disabled={importing}
                className="hidden"
                onChange={(e) => {
                  void handleFileChange(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>

        {parseError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {parseError}
          </div>
        )}

        {/* Step 3: Preview Parsed Rows */}
        {parsed && (
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-800">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                <span>
                  Pratinjau Data Terbaca ·{' '}
                  <span className="font-mono-tabular text-[#1a365d]">
                    {parsed.rows.length} peserta valid
                  </span>
                </span>
              </div>
              <div className="text-slate-600 font-medium">
                {newCount} baru · {updateCount} perbarui data
                {parsed.skippedCount > 0 && ` · ${parsed.skippedCount} baris dilewati`}
              </div>
            </div>

            {parsed.warnings.length > 0 && (
              <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 space-y-0.5">
                {parsed.warnings.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            )}

            <div className="max-h-60 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-2">No</th>
                    <th className="px-3 py-2">NISN</th>
                    <th className="px-3 py-2">Nama Lengkap</th>
                    <th className="px-3 py-2">Jenjang</th>
                    <th className="px-3 py-2">Kelas</th>
                    <th className="px-3 py-2">Password</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {parsed.rows.map((row, idx) => {
                    const isExisting = existingSet.has(row.nisn);
                    return (
                      <tr key={row.nisn} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono-tabular text-slate-500">{idx + 1}</td>
                        <td className="px-3 py-2 font-mono-tabular font-semibold text-slate-900">
                          {row.nisn}
                        </td>
                        <td className="px-3 py-2 text-slate-900">{row.name}</td>
                        <td className="px-3 py-2 text-slate-700">{row.gradeLevel}</td>
                        <td className="px-3 py-2 text-slate-700">{row.className}</td>
                        <td className="px-3 py-2 font-mono-tabular text-slate-600">
                          {row.password}
                        </td>
                        <td className="px-3 py-2 font-semibold">
                          {isExisting ? (
                            <span className="text-amber-700">Perbarui</span>
                          ) : (
                            <span className="text-emerald-700">Baru</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {importing && progress && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-[#1a365d]">
              <span>Menyimpan data peserta ke database...</span>
              <span className="font-mono-tabular">
                {progress.processed} / {progress.total}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-blue-200 overflow-hidden">
              <div
                className="h-full bg-[#1e4e8c] transition-all duration-200"
                style={{
                  width: `${
                    progress.total > 0
                      ? Math.round((progress.processed / progress.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
          <Button type="button" variant="secondary" disabled={importing} onClick={handleResetAndClose}>
            Batal
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={importing || !parsed || parsed.rows.length === 0}
            onClick={handleSubmit}
          >
            {importing
              ? 'Menyimpan...'
              : parsed
              ? `Simpan ${parsed.rows.length} Peserta ke Database`
              : 'Simpan Peserta'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
