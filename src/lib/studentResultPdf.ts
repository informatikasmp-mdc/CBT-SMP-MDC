import { jsPDF } from 'jspdf';
import {
  AnswerKeyEntry,
  AnswerValue,
  Exam,
  ExamAnswerKey,
  ExamPackage,
  ExamSession,
  PackageQuestion,
  QUESTION_TYPE_LABELS,
} from '../types/database';
import { formatExamTextForDocument } from './examExporter';
import { gradeQuestionAnswer } from './supabase';

async function loadLogoPngDataUrl(): Promise<{
  dataUrl: string;
  width: number;
  height: number;
} | null> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Logo load failed'));
      img.src = '/assets/aistudio/index_bb99a570.png';
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 120;
    canvas.height = img.naturalHeight || 120;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return {
      dataUrl: canvas.toDataURL('image/png'),
      width: canvas.width,
      height: canvas.height,
    };
  } catch {
    return null;
  }
}

export function formatStudentAnswerReadable(
  question: PackageQuestion,
  answer: AnswerValue | undefined,
  keyEntry?: AnswerKeyEntry
): string {
  if (answer === undefined || answer === null) return '(Tidak dijawab)';

  if (question.type === 'pg' && typeof answer === 'string') {
    if (!answer.trim()) return '(Tidak dijawab)';
    const idx = question.options.findIndex((o) => o.id === answer);
    if (idx >= 0) {
      return `${String.fromCharCode(65 + idx)}. ${formatExamTextForDocument(question.options[idx].text)}`;
    }
    return answer;
  }

  if (question.type === 'pg_kompleks' && Array.isArray(answer)) {
    if (answer.length === 0) return '(Tidak dijawab)';
    return answer
      .map((id) => {
        const idx = question.options.findIndex((o) => o.id === id);
        return idx >= 0
          ? `${String.fromCharCode(65 + idx)}. ${formatExamTextForDocument(question.options[idx].text)}`
          : id;
      })
      .join(' | ');
  }

  if (question.type === 'true_false' && typeof answer === 'string') {
    if (answer === 'true') return 'Benar';
    if (answer === 'false') return 'Salah';
    return '(Tidak dijawab)';
  }

  if (question.type === 'fill_in_blank' && Array.isArray(answer)) {
    const cleaned = answer.map((s) => String(s || '').trim());
    if (cleaned.every((s) => !s)) return '(Tidak dijawab)';
    return cleaned.map((s, i) => `(${i + 1}) ${s || '—'}`).join('; ');
  }

  if (
    question.type === 'matching' &&
    answer &&
    typeof answer === 'object' &&
    !Array.isArray(answer)
  ) {
    const pairs = question.matchingPairs || keyEntry?.matchingPairs || [];
    if (pairs.length === 0) return '(Tidak dijawab)';
    const lines = pairs.map((pair, idx) => {
      const selectedRightId = answer[pair.id] || '';
      const selectedOpt = question.options.find((o) => o.id === selectedRightId);
      const rightLabel = selectedOpt
        ? formatExamTextForDocument(selectedOpt.text)
        : '(Belum dipilih)';
      return `${idx + 1}. ${formatExamTextForDocument(pair.left)} → ${rightLabel}`;
    });
    return lines.join(' | ');
  }

  if (question.type === 'ordering' && Array.isArray(answer)) {
    if (answer.length === 0) return '(Tidak dijawab)';
    return answer
      .map((id, idx) => {
        const opt = question.options.find((o) => o.id === id);
        return `${idx + 1}. ${opt ? formatExamTextForDocument(opt.text) : id}`;
      })
      .join(' → ');
  }

  if (typeof answer === 'string') {
    return answer.trim() ? formatExamTextForDocument(answer) : '(Tidak dijawab)';
  }

  return '(Tidak dijawab)';
}

export function formatAnswerKeyReadable(
  question: PackageQuestion,
  keyEntry: AnswerKeyEntry | undefined
): string {
  if (!keyEntry) return '—';
  if (question.type === 'pg' || question.type === 'pg_kompleks') {
    const items = keyEntry.correctOptionIds
      .map((id) => {
        const idx = question.options.findIndex((o) => o.id === id);
        return idx >= 0
          ? `${String.fromCharCode(65 + idx)}. ${formatExamTextForDocument(question.options[idx].text)}`
          : '';
      })
      .filter(Boolean);
    return items.join(' | ') || '—';
  }
  if (question.type === 'true_false') {
    return keyEntry.correctOptionIds[0] === 'false' ? 'Salah' : 'Benar';
  }
  if (question.type === 'fill_in_blank') {
    return keyEntry.essayKeywords.map((k, i) => `(${i + 1}) ${k}`).join('; ') || '—';
  }
  if (question.type === 'matching') {
    const pairs = keyEntry.matchingPairs || [];
    return (
      pairs
        .map(
          (p, idx) =>
            `${idx + 1}. ${formatExamTextForDocument(p.left)} → ${formatExamTextForDocument(p.right)}`
        )
        .join(' | ') || '—'
    );
  }
  if (question.type === 'ordering') {
    return (
      keyEntry.correctOptionIds
        .map((id, idx) => {
          const opt = question.options.find((o) => o.id === id);
          return `${idx + 1}. ${opt ? formatExamTextForDocument(opt.text) : id}`;
        })
        .join(' → ') || '—'
    );
  }
  if (question.type === 'esai_uraian') {
    return keyEntry.essayKeywords.length > 0
      ? `Pedoman/Rubrik Guru: ${keyEntry.essayKeywords.join('; ')}`
      : 'Penilaian manual guru';
  }
  return keyEntry.essayKeywords.length > 0
    ? `Kata kunci: ${keyEntry.essayKeywords.join(', ')}`
    : 'Penilaian manual guru';
}

function formatDateIndonesian(raw: unknown): string {
  if (!raw) return new Date().toLocaleDateString('id-ID', { dateStyle: 'long' });
  try {
    let dt: Date;
    if (raw instanceof Date) {
      dt = raw;
    } else if (typeof raw === 'object' && raw !== null && 'toDate' in raw) {
      dt = (raw as { toDate: () => Date }).toDate();
    } else {
      dt = new Date(String(raw));
    }
    if (Number.isNaN(dt.getTime())) {
      return new Date().toLocaleDateString('id-ID', { dateStyle: 'long' });
    }
    return dt.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return new Date().toLocaleDateString('id-ID', { dateStyle: 'long' });
  }
}

export async function exportStudentResultToPdf(params: {
  session: ExamSession;
  exam: Exam;
  pkg: ExamPackage | null;
  answerKey: ExamAnswerKey | null;
}): Promise<void> {
  const { session, exam, pkg, answerKey } = params;
  const kkm = exam.kkm ?? pkg?.kkm ?? 75;
  const passed = session.score >= kkm;

  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 15;
  const maxWidth = pageWidth - margin * 2;
  let y = 16;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 16) {
      pdf.addPage();
      y = 16;
    }
  };

  const writeWrapped = (
    text: string,
    x: number,
    width: number,
    fontSize = 9.5,
    bold = false,
    color: [number, number, number] = [15, 23, 42]
  ) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(fontSize);
    pdf.setTextColor(color[0], color[1], color[2]);
    const lines = pdf.splitTextToSize(text, width) as string[];
    const lineHeight = fontSize * 0.44;
    for (const line of lines) {
      ensureSpace(lineHeight + 2);
      pdf.text(line, x, y);
      y += lineHeight;
    }
  };

  // School header with optional logo
  const logo = await loadLogoPngDataUrl();
  if (logo) {
    pdf.addImage(logo.dataUrl, 'PNG', margin, y - 2, 13, 13);
  }
  const titleX = logo ? margin + 17 : margin;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.setTextColor(26, 54, 93);
  pdf.text('LAPORAN HASIL UJIAN & PANDUAN BELAJAR — CBT MDC', titleX, y + 3);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(
    `${exam.title}  •  ${exam.subject} (${exam.gradeLevel})`,
    titleX,
    y + 8.5
  );
  y += 16;

  pdf.setDrawColor(203, 213, 225);
  pdf.line(margin, y, pageWidth - margin, y);
  y += 5;

  // Identity + Score Summary Card
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(203, 213, 225);
  pdf.roundedRect(margin, y, maxWidth, 30, 2, 2, 'FD');

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(71, 85, 105);
  pdf.text('Nama Peserta', margin + 4, y + 6);
  pdf.text('NISN / Kelas', margin + 4, y + 13);
  pdf.text('Waktu Selesai', margin + 4, y + 20);
  pdf.text('Soal Terjawab', margin + 4, y + 26.5);

  pdf.setFont('helvetica', 'bold');
  pdf.setTextColor(15, 23, 42);
  pdf.text(`: ${session.studentName}`, margin + 32, y + 6);
  pdf.text(`: ${session.nisn} / ${session.className}`, margin + 32, y + 13);
  pdf.text(`: ${formatDateIndonesian(session.finishedAt)}`, margin + 32, y + 20);
  pdf.text(
    `: ${session.answeredCount} / ${session.totalQuestions} soal`,
    margin + 32,
    y + 26.5
  );

  // Score Box on Right
  const scoreBoxX = margin + maxWidth - 52;
  pdf.setFillColor(passed ? 236 : 254, passed ? 253 : 242, passed ? 245 : 242);
  pdf.setDrawColor(passed ? 16 : 220, passed ? 185 : 38, passed ? 129 : 38);
  pdf.roundedRect(scoreBoxX, y + 3, 48, 24, 2, 2, 'FD');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(passed ? 6 : 153, passed ? 95 : 27, passed ? 70 : 27);
  pdf.text(`NILAI AKHIR (KKM ${kkm})`, scoreBoxX + 24, y + 8, { align: 'center' });

  pdf.setFontSize(19);
  pdf.text(String(session.score), scoreBoxX + 24, y + 17.5, { align: 'center' });

  pdf.setFontSize(8);
  pdf.text(passed ? 'TUNTAS' : 'DI BAWAH KKM', scoreBoxX + 24, y + 23.5, {
    align: 'center',
  });
  y += 35;

  // Remediation banner if below KKM
  if (!passed) {
    const noticeText = `Catatan Belajar: Nilai Anda (${session.score}) masih di bawah KKM (${kkm}). Gunakan rincian jawaban, kunci jawaban, dan catatan koreksi guru di bawah ini sebagai bahan evaluasi untuk belajar kembali.`;
    const noticeLines = pdf.splitTextToSize(noticeText, maxWidth - 8) as string[];
    const boxH = Math.max(14, noticeLines.length * 4.5 + 6);
    ensureSpace(boxH + 4);
    pdf.setFillColor(255, 251, 235);
    pdf.setDrawColor(245, 158, 11);
    pdf.roundedRect(margin, y, maxWidth, boxH, 2, 2, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.setTextColor(146, 64, 14);
    noticeLines.forEach((line, i) => {
      pdf.text(line, margin + 4, y + 5.5 + i * 4.5);
    });
    y += boxH + 5;
  } else {
    const passText = `Selamat! Anda telah mencapai ketuntasan belajar (Nilai ${session.score} >= KKM ${kkm}). Simpan dokumen ini sebagai arsip hasil belajar Anda.`;
    const passLines = pdf.splitTextToSize(passText, maxWidth - 8) as string[];
    const boxH = Math.max(12, passLines.length * 4.5 + 5);
    ensureSpace(boxH + 4);
    pdf.setFillColor(240, 253, 244);
    pdf.setDrawColor(34, 197, 94);
    pdf.roundedRect(margin, y, maxWidth, boxH, 2, 2, 'FD');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(22, 101, 52);
    passLines.forEach((line, i) => {
      pdf.text(line, margin + 4, y + 5 + i * 4.5);
    });
    y += boxH + 5;
  }

  // Ordered Questions Review
  if (pkg && pkg.questions.length > 0) {
    ensureSpace(12);
    writeWrapped(
      'PEMBAHASAN & RINCIAN JAWABAN PESERTA',
      margin,
      maxWidth,
      11,
      true,
      [26, 54, 93]
    );
    y += 2;

    const qById = new Map(pkg.questions.map((q) => [q.id, q]));
    const orderedQuestions: PackageQuestion[] =
      session.questionOrder && session.questionOrder.length > 0
        ? session.questionOrder
            .map((id) => qById.get(id))
            .filter((q): q is PackageQuestion => Boolean(q))
        : [...pkg.questions].sort((a, b) => a.orderIndex - b.orderIndex);

    // Append any questions missing from questionOrder
    for (const q of pkg.questions) {
      if (!orderedQuestions.some((item) => item.id === q.id)) {
        orderedQuestions.push(q);
      }
    }

    const narrativeMap = new Map(pkg.narratives.map((n) => [n.id, n]));
    const renderedNarratives = new Set<string>();

    for (let i = 0; i < orderedQuestions.length; i++) {
      const q = orderedQuestions[i];

      if (q.narrativeId && !renderedNarratives.has(q.narrativeId)) {
        const nar = narrativeMap.get(q.narrativeId);
        if (nar) {
          renderedNarratives.add(q.narrativeId);
          ensureSpace(16);
          writeWrapped(
            `Wacana: ${nar.title}`,
            margin,
            maxWidth,
            9.5,
            true,
            [30, 78, 140]
          );
          const cleanNar = formatExamTextForDocument(nar.content);
          writeWrapped(
            cleanNar.length > 850 ? `${cleanNar.slice(0, 850)}...` : cleanNar,
            margin + 2,
            maxWidth - 4,
            8.5,
            false,
            [71, 85, 105]
          );
          y += 2;
        }
      }

      const keyEntry = answerKey?.keys?.[q.id];
      const studentAns = session.answers?.[q.id];
      const manualScore = session.manualScores?.[q.id];
      const manualNote = session.manualNotes?.[q.id];

      let statusLabel = 'Belum Dinilai';
      let statusColor: [number, number, number] = [100, 116, 139];

      if (q.type === 'esai_uraian' || typeof manualScore === 'number') {
        const gained = typeof manualScore === 'number' ? manualScore : 0;
        const maxW = q.weight || 1;
        statusLabel = `Skor Guru: ${gained} / ${maxW}`;
        statusColor = gained >= maxW * 0.6 ? [22, 101, 52] : [180, 83, 9];
      } else if (keyEntry) {
        const graded = gradeQuestionAnswer(keyEntry, studentAns);
        if (graded.isFullyCorrect) {
          statusLabel = `Benar (${keyEntry.weight}/${keyEntry.weight})`;
          statusColor = [22, 101, 52];
        } else if (graded.earnedRatio > 0) {
          statusLabel = `Sebagian Benar (${Number((graded.earnedRatio * keyEntry.weight).toFixed(2))}/${keyEntry.weight})`;
          statusColor = [180, 83, 9];
        } else {
          statusLabel = `Perlu Dipelajari (0/${keyEntry.weight})`;
          statusColor = [185, 28, 28];
        }
      }

      ensureSpace(22);
      pdf.setDrawColor(226, 232, 240);
      pdf.line(margin, y, pageWidth - margin, y);
      y += 4;

      writeWrapped(
        `${i + 1}. [${QUESTION_TYPE_LABELS[q.type]}]  •  ${statusLabel}`,
        margin,
        maxWidth,
        9.5,
        true,
        statusColor
      );

      writeWrapped(
        formatExamTextForDocument(q.prompt),
        margin + 2,
        maxWidth - 4,
        9.5,
        false,
        [15, 23, 42]
      );

      const ansText = formatStudentAnswerReadable(q, studentAns, keyEntry);
      writeWrapped(
        `Jawaban Anda: ${ansText}`,
        margin + 3,
        maxWidth - 6,
        9,
        false,
        [30, 41, 59]
      );

      if (keyEntry) {
        const keyText = formatAnswerKeyReadable(q, keyEntry);
        writeWrapped(
          `Kunci / Pedoman: ${keyText}`,
          margin + 3,
          maxWidth - 6,
          9,
          true,
          [30, 78, 140]
        );
      }

      if (manualNote && manualNote.trim()) {
        writeWrapped(
          `Catatan Guru: ${manualNote.trim()}`,
          margin + 3,
          maxWidth - 6,
          9,
          false,
          [146, 64, 14]
        );
      }

      y += 2;
    }
  }

  const safeSubject = exam.subject.replace(/\s+/g, '_');
  pdf.save(`Hasil_Ujian_${session.nisn}_${safeSubject}.pdf`);
}
