import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { jsPDF } from 'jspdf';
import { Exam, Narrative, Question, QUESTION_TYPE_LABELS } from '../types/database';

/**
 * Converts LaTeX & markdown styling into clean readable Unicode text for DOCX/PDF printouts.
 */
export function formatExamTextForDocument(raw: string): string {
  if (!raw) return '';

  // 1. Convert ```chart ... ``` JSON blocks into human-readable summary lines
  let txt = raw.replace(/```chart\s*\n([\s\S]*?)```/g, (_match, jsonBody: string) => {
    try {
      const parsed = JSON.parse(jsonBody) as {
        title?: string;
        type?: string;
        data?: Array<{ label?: string; value?: number }>;
      };
      const labelType =
        parsed.type === 'line' ? 'Grafik Garis' : parsed.type === 'pie' ? 'Diagram Lingkaran' : 'Grafik Batang';
      const titlePart = parsed.title ? `${labelType}: ${parsed.title}` : labelType;
      const points = Array.isArray(parsed.data)
        ? parsed.data.map((d) => `${d.label ?? '-'}: ${d.value ?? 0}`).join(', ')
        : '';
      return points ? `[${titlePart} — ${points}]` : `[${titlePart}]`;
    } catch {
      return '[Grafik Data]';
    }
  });

  // 2. Convert inline video & image tokens
  txt = txt
    .replace(/\[\[video\|([^|\]]*)\|([^\]]+)\]\]/gi, (_m, title: string, url: string) => {
      const cleanTitle = (title || 'Video Pembelajaran').trim();
      return `[Video: ${cleanTitle} — ${url.trim()}]`;
    })
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string) => {
      return alt.trim() ? `[Gambar: ${alt.trim()}]` : '[Gambar]';
    });

  // 3. Clean markdown pipe table separators & headings
  txt = txt
    .replace(/^\|[\s:|-]+\|\s*$/gm, '')
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1');

  txt = txt
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '($1)/($2)')
    .replace(/\\sqrt\{([^}]*)\}/g, '√($1)')
    .replace(/\\int_\{([^}]*)\}\^\{([^}]*)\}/g, '∫[$1..$2]')
    .replace(/\\int/g, '∫')
    .replace(/\\sum_\{([^}]*)\}\^\{([^}]*)\}/g, 'Σ[$1..$2]')
    .replace(/\\sum/g, 'Σ')
    .replace(/\\xrightarrow\{([^}]*)\}/g, '—($1)→')
    .replace(/\\rightarrow/g, '→')
    .replace(/\\Omega/g, 'Ω')
    .replace(/\\Delta/g, 'Δ')
    .replace(/\\cdot/g, '·')
    .replace(/\\times/g, '×')
    .replace(/\\pm/g, '±')
    .replace(/\\le/g, '≤')
    .replace(/\\ge/g, '≥')
    .replace(/\\neq/g, '≠')
    .replace(/\\circ/g, '°')
    .replace(/\\,/g, ' ')
    .replace(/\\;/g, ' ')
    .replace(/_\{([^}]*)\}/g, '$1')
    .replace(/\^\{([^}]*)\}/g, '^$1')
    .replace(/\$\$/g, '')
    .replace(/\$/g, '');

  return txt.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

async function loadImageAsPngBytes(
  imageUrl: string
): Promise<{ bytes: Uint8Array; dataUrl: string; width: number; height: number } | null> {
  if (!imageUrl) return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = imageUrl;
    });

    const maxW = 460;
    const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const pngDataUrl = canvas.toDataURL('image/png');
    const base64 = pngDataUrl.split(',')[1];
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { bytes, dataUrl: pngDataUrl, width: w, height: h };
  } catch {
    return null;
  }
}

function getAnswerKeySummary(q: Question): string {
  if (q.type === 'pg' || q.type === 'pg_kompleks') {
    const letters = q.correctOptionIds
      .map((id) => {
        const idx = q.options.findIndex((o) => o.id === id);
        return idx >= 0 ? String.fromCharCode(65 + idx) : '';
      })
      .filter(Boolean);
    return letters.join(', ') || '—';
  }
  if (q.type === 'true_false') {
    return q.correctOptionIds[0] === 'false' ? 'Salah' : 'Benar';
  }
  if (q.type === 'fill_in_blank') {
    return q.essayKeywords.map((k, i) => `(${i + 1}) ${k}`).join('; ');
  }
  if (q.type === 'matching' && q.matchingPairs?.length) {
    return q.matchingPairs
      .map((p, i) => `${i + 1}. ${formatExamTextForDocument(p.left)} → ${formatExamTextForDocument(p.right)}`)
      .join(' | ');
  }
  if (q.type === 'ordering') {
    return q.options.map((o, i) => `${i + 1}. ${formatExamTextForDocument(o.text)}`).join(' → ');
  }
  if (q.type === 'esai_uraian') {
    return q.essayKeywords.length > 0
      ? `Penilaian manual guru (Maks ${q.weight} poin) — Pedoman: ${q.essayKeywords.join('; ')}`
      : `Penilaian manual guru (Maks ${q.weight} poin)`;
  }
  return q.essayKeywords.length > 0
    ? `Kata kunci: ${q.essayKeywords.join(', ')}`
    : 'Penilaian manual guru';
}

export async function exportExamToDocx(params: {
  exam: Exam;
  questions: Question[];
  narratives: Narrative[];
  includeAnswerKey: boolean;
}): Promise<void> {
  const { exam, questions, narratives, includeAnswerKey } = params;
  const narrativeMap = new Map(narratives.map((n) => [n.id, n]));
  const renderedNarratives = new Set<string>();

  const children: Array<Paragraph | Table> = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      heading: HeadingLevel.HEADING_1,
      children: [
        new TextRun({
          text: exam.title.toUpperCase(),
          bold: true,
          size: 28,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: `Mata Pelajaran: ${exam.subject}  |  Jenjang: ${exam.gradeLevel}  |  Durasi: ${exam.durationMinutes} Menit  |  Jumlah Soal: ${questions.length}`,
          size: 20,
          color: '475569',
        }),
      ],
    }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              children: [new Paragraph('Nama Peserta : ____________________________________')],
            }),
            new TableCell({
              children: [new Paragraph('NISN / Kelas : ________________________')],
            }),
          ],
        }),
      ],
    }),
    new Paragraph({ text: '', spacing: { after: 200 } }),
  ];

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];

    // Print shared narrative once before first linked question
    if (q.narrativeId && !renderedNarratives.has(q.narrativeId)) {
      const nar = narrativeMap.get(q.narrativeId);
      if (nar) {
        renderedNarratives.add(q.narrativeId);
        children.push(
          new Paragraph({
            spacing: { before: 160, after: 80 },
            children: [
              new TextRun({
                text: nar.title,
                bold: true,
                size: 22,
                color: '1E4E8C',
              }),
            ],
          })
        );
        if (nar.imageUrl) {
          const img = await loadImageAsPngBytes(nar.imageUrl);
          if (img) {
            children.push(
              new Paragraph({
                spacing: { after: 100 },
                children: [
                  new ImageRun({
                    data: img.bytes,
                    type: 'png',
                    transformation: { width: Math.min(420, img.width), height: Math.round((Math.min(420, img.width) / img.width) * img.height) },
                  }),
                ],
              })
            );
          }
        }
        children.push(
          new Paragraph({
            spacing: { after: nar.videoUrl ? 80 : 160 },
            children: [new TextRun({ text: formatExamTextForDocument(nar.content), size: 21 })],
          })
        );
        if (nar.videoUrl) {
          children.push(
            new Paragraph({
              spacing: { after: 160 },
              children: [
                new TextRun({
                  text: `Tautan Video Wacana: ${nar.videoUrl}`,
                  size: 19,
                  color: '1E4E8C',
                  italics: true,
                }),
              ],
            })
          );
        }
      }
    }

    // Question header & prompt
    children.push(
      new Paragraph({
        spacing: { before: 180, after: 80 },
        children: [
          new TextRun({
            text: `${i + 1}. [${QUESTION_TYPE_LABELS[q.type]}] `,
            bold: true,
            size: 22,
          }),
          new TextRun({
            text: formatExamTextForDocument(q.prompt),
            size: 22,
          }),
        ],
      })
    );

    if (q.imageUrl) {
      const img = await loadImageAsPngBytes(q.imageUrl);
      if (img) {
        children.push(
          new Paragraph({
            spacing: { after: 100 },
            children: [
              new ImageRun({
                data: img.bytes,
                type: 'png',
                transformation: { width: Math.min(380, img.width), height: Math.round((Math.min(380, img.width) / img.width) * img.height) },
              }),
            ],
          })
        );
      }
    }

    if (q.type === 'pg' || q.type === 'pg_kompleks') {
      q.options.forEach((opt, idx) => {
        const letter = String.fromCharCode(65 + idx);
        children.push(
          new Paragraph({
            indent: { left: 420 },
            spacing: { after: 40 },
            children: [
              new TextRun({
                text: `${letter}. ${formatExamTextForDocument(opt.text)}`,
                size: 21,
              }),
            ],
          })
        );
      });
    } else if (q.type === 'true_false') {
      children.push(
        new Paragraph({
          indent: { left: 420 },
          children: [new TextRun({ text: '[  ] Benar     [  ] Salah', size: 21 })],
        })
      );
    } else if (q.type === 'matching' && q.matchingPairs?.length) {
      const shuffledRights = [...q.matchingPairs]
        .map((p) => p.right)
        .sort((a, b) => a.localeCompare(b));
      const rows = [
        new TableRow({
          children: [
            new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: 'Kolom Kiri (Premis)', bold: true })] })] }),
            new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: 'Pilihan Pasangan (Kolom Kanan)', bold: true })] })] }),
          ],
        }),
        ...q.matchingPairs.map(
          (p, idx) =>
            new TableRow({
              children: [
                new TableCell({
                  children: [new Paragraph(`${idx + 1}. ${formatExamTextForDocument(p.left)}  [ ___ ]`)],
                }),
                new TableCell({
                  children: [
                    new Paragraph(
                      `${String.fromCharCode(65 + idx)}. ${formatExamTextForDocument(
                        shuffledRights[idx] || p.right
                      )}`
                    ),
                  ],
                }),
              ],
            })
        ),
      ];
      children.push(
        new Table({
          width: { size: 95, type: WidthType.PERCENTAGE },
          borders: {
            top: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
            bottom: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
            left: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
            right: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
            insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
            insideVertical: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
          },
          rows,
        })
      );
    } else if (q.type === 'ordering') {
      q.options.forEach((opt) => {
        children.push(
          new Paragraph({
            indent: { left: 420 },
            spacing: { after: 40 },
            children: [
              new TextRun({ text: `[ ___ ]  ${formatExamTextForDocument(opt.text)}`, size: 21 }),
            ],
          })
        );
      });
    } else if (q.type === 'esai') {
      children.push(
        new Paragraph({
          indent: { left: 420 },
          spacing: { before: 60, after: 120 },
          children: [
            new TextRun({
              text: 'Jawaban: ________________________________________________________________________',
              size: 20,
              color: '64748B',
            }),
          ],
        })
      );
    } else if (q.type === 'esai_uraian') {
      for (let lineIdx = 0; lineIdx < 4; lineIdx++) {
        children.push(
          new Paragraph({
            indent: { left: 420 },
            spacing: { before: lineIdx === 0 ? 60 : 20, after: lineIdx === 3 ? 140 : 40 },
            children: [
              new TextRun({
                text:
                  lineIdx === 0
                    ? 'Uraian: _________________________________________________________________________'
                    : '________________________________________________________________________________',
                size: 20,
                color: '64748B',
              }),
            ],
          })
        );
      }
    }
  }

  if (includeAnswerKey && questions.length > 0) {
    children.push(new Paragraph({ children: [new PageBreak()] }));
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { after: 140 },
        children: [
          new TextRun({
            text: `KUNCI JAWABAN — ${exam.subject.toUpperCase()}`,
            bold: true,
            size: 24,
          }),
        ],
      })
    );
    questions.forEach((q, idx) => {
      children.push(
        new Paragraph({
          spacing: { after: 60 },
          children: [
            new TextRun({ text: `${idx + 1}. (${QUESTION_TYPE_LABELS[q.type]}) `, bold: true, size: 20 }),
            new TextRun({ text: getAnswerKeySummary(q), size: 20 }),
          ],
        })
      );
    });
  }

  const doc = new Document({
    sections: [{ children }],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Paket_Soal_${exam.subject.replace(/\s+/g, '_')}.docx`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportExamToPdf(params: {
  exam: Exam;
  questions: Question[];
  narratives: Narrative[];
  includeAnswerKey: boolean;
}): Promise<void> {
  const { exam, questions, narratives, includeAnswerKey } = params;
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 16;
  const maxWidth = pageWidth - margin * 2;
  let y = 18;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 16) {
      pdf.addPage();
      y = 18;
    }
  };

  const writeWrapped = (text: string, x: number, width: number, fontSize = 10.5, bold = false) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(fontSize);
    const lines = pdf.splitTextToSize(text, width) as string[];
    const lineHeight = fontSize * 0.45;
    for (const line of lines) {
      ensureSpace(lineHeight + 2);
      pdf.text(line, x, y);
      y += lineHeight;
    }
  };

  // Header
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.text(exam.title.toUpperCase(), pageWidth / 2, y, { align: 'center' });
  y += 6;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(
    `Mapel: ${exam.subject}  |  Jenjang: ${exam.gradeLevel}  |  Durasi: ${exam.durationMinutes} Menit  |  ${questions.length} Soal`,
    pageWidth / 2,
    y,
    { align: 'center' }
  );
  y += 5;
  pdf.setTextColor(15, 23, 42);
  pdf.setDrawColor(203, 213, 225);
  pdf.rect(margin, y, maxWidth, 12);
  pdf.setFontSize(9.5);
  pdf.text('Nama Peserta: __________________________________', margin + 3, y + 7.5);
  pdf.text('NISN / Kelas: _____________________', margin + maxWidth * 0.56, y + 7.5);
  y += 18;

  const narrativeMap = new Map(narratives.map((n) => [n.id, n]));
  const renderedNarratives = new Set<string>();

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];

    if (q.narrativeId && !renderedNarratives.has(q.narrativeId)) {
      const nar = narrativeMap.get(q.narrativeId);
      if (nar) {
        renderedNarratives.add(q.narrativeId);
        ensureSpace(18);
        pdf.setTextColor(30, 78, 140);
        writeWrapped(nar.title, margin, maxWidth, 11, true);
        pdf.setTextColor(15, 23, 42);
        y += 1;

        if (nar.imageUrl) {
          const img = await loadImageAsPngBytes(nar.imageUrl);
          if (img) {
            const imgW = Math.min(110, maxWidth);
            const imgH = (imgW / img.width) * img.height;
            ensureSpace(imgH + 4);
            pdf.addImage(img.dataUrl, 'PNG', margin, y, imgW, imgH);
            y += imgH + 4;
          }
        }
        writeWrapped(formatExamTextForDocument(nar.content), margin, maxWidth, 10, false);
        if (nar.videoUrl) {
          pdf.setTextColor(30, 78, 140);
          writeWrapped(`Tautan Video Wacana: ${nar.videoUrl}`, margin, maxWidth, 9, false);
          pdf.setTextColor(15, 23, 42);
        }
        y += 4;
      }
    }

    ensureSpace(14);
    writeWrapped(
      `${i + 1}. [${QUESTION_TYPE_LABELS[q.type]}] ${formatExamTextForDocument(q.prompt)}`,
      margin,
      maxWidth,
      10.5,
      true
    );
    y += 1.5;

    if (q.imageUrl) {
      const img = await loadImageAsPngBytes(q.imageUrl);
      if (img) {
        const imgW = Math.min(100, maxWidth);
        const imgH = (imgW / img.width) * img.height;
        ensureSpace(imgH + 4);
        pdf.addImage(img.dataUrl, 'PNG', margin + 5, y, imgW, imgH);
        y += imgH + 3;
      }
    }

    if (q.type === 'pg' || q.type === 'pg_kompleks') {
      q.options.forEach((opt, idx) => {
        const letter = String.fromCharCode(65 + idx);
        writeWrapped(
          `${letter}. ${formatExamTextForDocument(opt.text)}`,
          margin + 6,
          maxWidth - 6,
          10,
          false
        );
      });
    } else if (q.type === 'true_false') {
      writeWrapped('[  ] Benar     [  ] Salah', margin + 6, maxWidth - 6, 10, false);
    } else if (q.type === 'matching' && q.matchingPairs?.length) {
      const shuffledRights = [...q.matchingPairs]
        .map((p) => p.right)
        .sort((a, b) => a.localeCompare(b));
      q.matchingPairs.forEach((p, idx) => {
        writeWrapped(
          `${idx + 1}. ${formatExamTextForDocument(p.left)} [ ___ ]    |    ${String.fromCharCode(65 + idx)}. ${formatExamTextForDocument(shuffledRights[idx] || p.right)}`,
          margin + 6,
          maxWidth - 6,
          9.5,
          false
        );
      });
    } else if (q.type === 'ordering') {
      q.options.forEach((opt) => {
        writeWrapped(
          `[ ___ ]  ${formatExamTextForDocument(opt.text)}`,
          margin + 6,
          maxWidth - 6,
          10,
          false
        );
      });
    } else if (q.type === 'esai') {
      writeWrapped(
        'Jawaban: _____________________________________________________________________',
        margin + 6,
        maxWidth - 6,
        9.5,
        false
      );
    } else if (q.type === 'esai_uraian') {
      writeWrapped(
        'Uraian: ______________________________________________________________________',
        margin + 6,
        maxWidth - 6,
        9.5,
        false
      );
      for (let lineIdx = 0; lineIdx < 3; lineIdx++) {
        writeWrapped(
          '______________________________________________________________________________',
          margin + 6,
          maxWidth - 6,
          9.5,
          false
        );
      }
    }

    y += 3.5;
  }

  if (includeAnswerKey && questions.length > 0) {
    pdf.addPage();
    y = 18;
    writeWrapped(`KUNCI JAWABAN — ${exam.subject.toUpperCase()}`, margin, maxWidth, 12, true);
    y += 3;
    questions.forEach((q, idx) => {
      writeWrapped(
        `${idx + 1}. [${QUESTION_TYPE_LABELS[q.type]}] ${getAnswerKeySummary(q)}`,
        margin,
        maxWidth,
        9.5,
        false
      );
      y += 1;
    });
  }

  pdf.save(`Paket_Soal_${exam.subject.replace(/\s+/g, '_')}.pdf`);
}
