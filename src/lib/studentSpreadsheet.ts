import * as XLSX from 'xlsx';
import { Student } from '../types/database';

export interface StudentImportRow {
  nisn: string;
  name: string;
  gradeLevel: string;
  className: string;
  password: string;
}

export interface StudentSpreadsheetParseResult {
  rows: StudentImportRow[];
  warnings: string[];
  totalRead: number;
  skippedCount: number;
}

function normalizeHeaderKey(key: string): string {
  return key
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function pickField(
  normalizedRow: Record<string, string>,
  aliases: string[]
): string {
  for (const alias of aliases) {
    const val = normalizedRow[alias];
    if (val !== undefined && val !== '') {
      return val;
    }
  }
  return '';
}

export function downloadStudentSpreadsheetTemplate(): void {
  const sampleRows = [
    {
      NISN: '0089911001',
      Nama_Lengkap: 'Nadia Kartika',
      Jenjang: 'XII IPA',
      Kelas: 'XII IPA 1',
      Password: 'siswa123',
    },
    {
      NISN: '0089911002',
      Nama_Lengkap: 'Rafi Pratama',
      Jenjang: 'XII IPA',
      Kelas: 'XII IPA 1',
      Password: 'siswa123',
    },
    {
      NISN: '0091122003',
      Nama_Lengkap: 'Siti Aisyah',
      Jenjang: 'IX',
      Kelas: 'IX A',
      Password: 'cbt2026',
    },
    {
      NISN: '0091122004',
      Nama_Lengkap: 'Dimas Wijaya',
      Jenjang: 'IX',
      Kelas: 'IX B',
      Password: 'cbt2026',
    },
  ];

  const ws = XLSX.utils.json_to_sheet(sampleRows, {
    header: ['NISN', 'Nama_Lengkap', 'Jenjang', 'Kelas', 'Password'],
  });

  // Force NISN and Password columns to stay as text so Excel preserves leading zeros
  for (let r = 1; r <= sampleRows.length; r++) {
    const nisnCell = ws[XLSX.utils.encode_cell({ r, c: 0 })];
    if (nisnCell) {
      nisnCell.t = 's';
      nisnCell.z = '@';
    }
    const pwdCell = ws[XLSX.utils.encode_cell({ r, c: 4 })];
    if (pwdCell) {
      pwdCell.t = 's';
      pwdCell.z = '@';
    }
  }

  ws['!cols'] = [
    { wch: 18 },
    { wch: 28 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
  ];

  const guideRows = [
    {
      Kolom: 'NISN',
      Status: 'Wajib',
      Aturan_Format:
        'Nomor induk unik peserta (huruf, angka, _ atau -, maks. 40 karakter). Disarankan format teks agar angka 0 di depan tidak hilang.',
      Contoh: '0089911001',
    },
    {
      Kolom: 'Nama_Lengkap',
      Status: 'Wajib',
      Aturan_Format: 'Nama lengkap peserta ujian (maks. 120 karakter).',
      Contoh: 'Nadia Kartika',
    },
    {
      Kolom: 'Jenjang',
      Status: 'Wajib',
      Aturan_Format:
        'Tingkat/jurusan peserta yang disesuaikan dengan pilihan Jenjang di halaman login ujian.',
      Contoh: 'XII IPA / IX / VIII',
    },
    {
      Kolom: 'Kelas',
      Status: 'Wajib',
      Aturan_Format: 'Nama rombongan belajar / kelas peserta.',
      Contoh: 'XII IPA 1 / IX A',
    },
    {
      Kolom: 'Password',
      Status: 'Opsional (Default: siswa123)',
      Aturan_Format:
        'Kata sandi login siswa. Jika dikosongkan, sistem mengisi otomatis "siswa123".',
      Contoh: 'siswa123',
    },
  ];

  const wsGuide = XLSX.utils.json_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 18 }, { wch: 24 }, { wch: 62 }, { wch: 22 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data_Peserta');
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Petunjuk_Pengisian');
  XLSX.writeFile(wb, 'Format_Impor_Data_Peserta_CBT.xlsx');
}

export function exportStudentsRosterExcel(students: Student[]): void {
  const rows = students.map((s) => ({
    NISN: s.nisn,
    Nama_Lengkap: s.name,
    Jenjang: s.gradeLevel,
    Kelas: s.className,
  }));
  const ws = XLSX.utils.json_to_sheet(
    rows.length
      ? rows
      : [{ NISN: '', Nama_Lengkap: 'Belum ada data peserta', Jenjang: '', Kelas: '' }]
  );
  for (let r = 1; r <= rows.length; r++) {
    const cell = ws[XLSX.utils.encode_cell({ r, c: 0 })];
    if (cell) {
      cell.t = 's';
      cell.z = '@';
    }
  }
  ws['!cols'] = [{ wch: 18 }, { wch: 30 }, { wch: 16 }, { wch: 18 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Daftar_Peserta');
  XLSX.writeFile(wb, 'Daftar_Peserta_CBT.xlsx');
}

export async function parseStudentSpreadsheet(
  file: File
): Promise<StudentSpreadsheetParseResult> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', raw: false });
  if (wb.SheetNames.length === 0) {
    throw new Error('File spreadsheet tidak memiliki lembar kerja (sheet).');
  }

  // Prefer sheet named Data_Peserta / DataSiswa if present, otherwise first sheet
  const preferredSheetName =
    wb.SheetNames.find((n) => /peserta|siswa|student/i.test(n)) || wb.SheetNames[0];
  const sheet = wb.Sheets[preferredSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: false,
  });

  if (rawRows.length === 0) {
    throw new Error('Lembar kerja kosong. Isi minimal 1 baris data peserta.');
  }

  const warnings: string[] = [];
  const byNisn = new Map<string, StudentImportRow>();
  let skippedCount = 0;

  rawRows.forEach((rawRow, idx) => {
    const normalized: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawRow)) {
      normalized[normalizeHeaderKey(k)] = String(v ?? '').trim();
    }

    const rawNisn = pickField(normalized, [
      'nisn',
      'username',
      'nopeserta',
      'nomorpeserta',
      'nis',
      'idsiswa',
      'idpeserta',
    ]);
    const rawName = pickField(normalized, [
      'namalengkap',
      'nama',
      'namapeserta',
      'namasiswa',
      'name',
      'fullname',
    ]);
    const rawGrade = pickField(normalized, [
      'jenjang',
      'tingkat',
      'gradelevel',
      'grade',
      'level',
    ]);
    const rawClass = pickField(normalized, [
      'kelas',
      'classname',
      'class',
      'rombel',
    ]);
    const rawPassword = pickField(normalized, [
      'password',
      'katasandi',
      'sandi',
      'pin',
      'pass',
    ]);

    // Ignore completely blank spreadsheet rows
    if (!rawNisn && !rawName && !rawGrade && !rawClass) {
      return;
    }

    const nisn = rawNisn.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    const name = rawName.slice(0, 120);

    if (!nisn || !name) {
      skippedCount += 1;
      if (warnings.length < 5) {
        warnings.push(
          `Baris ${idx + 2}: dilewati karena kolom NISN atau Nama Lengkap kosong/tidak valid.`
        );
      }
      return;
    }

    const gradeLevel = (rawGrade || 'Umum').slice(0, 40);
    const className = (rawClass || gradeLevel || 'Umum').slice(0, 40);
    const password = (rawPassword || 'siswa123').slice(0, 64);

    if (byNisn.has(nisn) && warnings.length < 5) {
      warnings.push(
        `Baris ${idx + 2}: NISN ${nisn} muncul lebih dari sekali; data terbaru dipakai.`
      );
    }

    byNisn.set(nisn, {
      nisn,
      name,
      gradeLevel,
      className,
      password,
    });
  });

  const rows = Array.from(byNisn.values());
  if (rows.length === 0) {
    throw new Error(
      'Tidak ada baris peserta valid yang terbaca. Pastikan header kolom menggunakan NISN dan Nama_Lengkap (atau unduh format resmi).'
    );
  }

  return {
    rows,
    warnings,
    totalRead: rawRows.length,
    skippedCount,
  };
}
