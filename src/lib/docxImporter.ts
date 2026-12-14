import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { MatchingPair, Narrative, Question, QuestionOption, QuestionType } from '../types/database';
import { compressDataUrlToWebP, generateId } from './crypto';
import { convertHtmlToRichMarkdown, convertTsvTablesInText } from './tablePaste';

export type ParsedNarrativeDraft = Omit<Narrative, 'createdAt' | 'updatedAt'>;
export type ParsedDocxQuestionDraft = Omit<Question, 'createdAt' | 'updatedAt'>;

export interface DocxStimulusPreview {
  narrative: ParsedNarrativeDraft;
  linkedQuestionNumbers: number[];
}

export interface DocxParseResult {
  narratives: DocxStimulusPreview[];
  questions: ParsedDocxQuestionDraft[];
  warnings: string[];
  rawMarkdownPreview: string;
}

function makeOpts(texts: string[]): QuestionOption[] {
  return texts.map((text, idx) => ({
    id: `opt_${String.fromCharCode(97 + idx)}_${idx}`,
    text: text.trim(),
  }));
}

function parseQuestionRangeText(rangeStr: string): number[] {
  const nums = new Set<number>();
  // Match ranges like "1-3", "1–3", "1 s.d. 3", "1 to 3", "1 sampai 3"
  const rangeRegex = /(\d{1,3})\s*(?:-|–|—|s\.?d\.?|sampai(?:\s+dengan)?|to)\s*(\d{1,3})/gi;
  let m: RegExpExecArray | null;
  let cleaned = rangeStr;
  while ((m = rangeRegex.exec(rangeStr)) !== null) {
    const start = Number(m[1]);
    const end = Number(m[2]);
    if (start > 0 && end >= start && end - start <= 50) {
      for (let n = start; n <= end; n++) nums.add(n);
    }
    cleaned = cleaned.replace(m[0], ' ');
  }
  // Match individual numbers like "1, 2, dan 3"
  const singleRegex = /\b(\d{1,3})\b/g;
  while ((m = singleRegex.exec(cleaned)) !== null) {
    const val = Number(m[1]);
    if (val > 0 && val <= 300) nums.add(val);
  }
  return Array.from(nums).sort((a, b) => a - b);
}

/**
 * Extracts textboxes (<w:txbxContent>) from word/document.xml if mammoth missed them
 * (for example, floating Word Text Boxes used as stimulus boxes).
 */
async function extractFallbackTextBoxHtml(arrayBuffer: ArrayBuffer, existingPlainText: string): Promise<string> {
  try {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const docXmlFile = zip.file('word/document.xml');
    if (!docXmlFile) return '';
    const xmlStr = await docXmlFile.async('string');
    if (!xmlStr.includes('txbxContent')) return '';

    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlStr, 'application/xml');
    const txbxNodes = Array.from(xmlDoc.getElementsByTagNameNS('*', 'txbxContent'));
    if (txbxNodes.length === 0) return '';

    const normalizedExisting = existingPlainText.replace(/\s+/g, ' ').toLowerCase();
    const extraHtmlParts: string[] = [];

    for (const box of txbxNodes) {
      const boxText = (box.textContent || '').replace(/\s+/g, ' ').trim();
      if (!boxText || boxText.length < 15) continue;
      // Check if its opening words already appear in mammoth output
      const snippet = boxText.slice(0, 40).toLowerCase();
      if (normalizedExisting.includes(snippet)) continue;

      const childrenHtml: string[] = [];
      for (const child of Array.from(box.childNodes)) {
        if (child.nodeType !== 1) continue;
        const localName = (child as Element).localName;
        if (localName === 'p') {
          const pText = Array.from((child as Element).getElementsByTagNameNS('*', 't'))
            .map((t) => t.textContent || '')
            .join('');
          if (pText.trim()) childrenHtml.push(`<p>${pText.trim()}</p>`);
        } else if (localName === 'tbl') {
          const rows = Array.from((child as Element).getElementsByTagNameNS('*', 'tr'));
          const trHtml = rows
            .map((tr) => {
              const cells = Array.from(tr.getElementsByTagNameNS('*', 'tc'));
              const tdHtml = cells
                .map((tc) => {
                  const tcText = Array.from(tc.getElementsByTagNameNS('*', 't'))
                    .map((t) => t.textContent || '')
                    .join(' ')
                    .trim();
                  return `<td>${tcText}</td>`;
                })
                .join('');
              return `<tr>${tdHtml}</tr>`;
            })
            .join('');
          if (trHtml) childrenHtml.push(`<table>${trHtml}</table>`);
        }
      }

      if (childrenHtml.length > 0) {
        extraHtmlParts.push(childrenHtml.join('\n'));
      }
    }

    return extraHtmlParts.join('\n');
  } catch {
    return '';
  }
}

/**
 * Extracts embedded base64 images from HTML, compresses them to lean WebP,
 * and replaces them with marker tokens [[DOCX_IMG_N]] so they survive text segmentation cleanly.
 */
async function extractAndCompressHtmlImages(
  html: string
): Promise<{ htmlWithTokens: string; imagesByToken: Map<string, string> }> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const imgs = Array.from(doc.querySelectorAll('img'));
  const imagesByToken = new Map<string, string>();

  let idx = 0;
  for (const img of imgs) {
    const src = (img.getAttribute('src') || '').trim();
    if (!src) {
      img.remove();
      continue;
    }
    const token = `[[DOCX_IMG_${idx++}]]`;
    const compressed = src.startsWith('data:image/')
      ? await compressDataUrlToWebP(src, 900, 0.78)
      : src;
    imagesByToken.set(token, compressed);
    const placeholder = doc.createTextNode(`\n${token}\n`);
    img.replaceWith(placeholder);
  }

  return {
    htmlWithTokens: doc.body.innerHTML,
    imagesByToken,
  };
}

function extractFirstImageFromLines(
  lines: string[],
  imagesByToken: Map<string, string>
): { primaryImageUrl: string; cleanedLines: string[] } {
  let primaryImageUrl = '';
  const cleanedLines: string[] = [];

  for (const line of lines) {
    const tokenMatch = line.match(/\[\[DOCX_IMG_(\d+)\]\]/g);
    if (!tokenMatch) {
      cleanedLines.push(line);
      continue;
    }

    let updated = line;
    for (const token of tokenMatch) {
      const url = imagesByToken.get(token) || '';
      if (!primaryImageUrl && url) {
        primaryImageUrl = url;
        updated = updated.replace(token, '').trim();
      } else if (url) {
        updated = updated.replace(token, `![Gambar Pendukung](${url})`).trim();
      } else {
        updated = updated.replace(token, '').trim();
      }
    }
    if (updated) cleanedLines.push(updated);
  }

  return { primaryImageUrl, cleanedLines };
}

function stripOuterMarkdownEmphasis(text: string): string {
  return text
    .trim()
    .replace(/^\*\*(.+)\*\*$/, '$1')
    .replace(/^__(.+)__$/, '$1')
    .trim();
}

function isStimulusHeaderLine(line: string): {
  matched: boolean;
  title: string;
  rangeNumbers: number[];
} {
  const clean = stripOuterMarkdownEmphasis(line.replace(/^#{1,3}\s+/, ''));
  if (!clean) return { matched: false, title: '', rangeNumbers: [] };

  // Pattern 1: STIMULUS 1 · ... — untuk soal 1–3  |  WACANA 1 ...  |  BACAAN 2 ...
  const directMatch = clean.match(
    /^(STIMULUS|WACANA|BACAAN|NARASI|TEKS|PASSAGE)\s*(\d*[A-Z]?)\b(.*)$/i
  );
  if (directMatch) {
    const tail = directMatch[3] || '';
    const rangeMatch = tail.match(/(?:untuk(?:\s+menjawab)?\s+soal|for\s+questions?)\s*(?:no\.?|nomor)?\s*(.+)$/i);
    const rangeNumbers = rangeMatch ? parseQuestionRangeText(rangeMatch[1]) : [];
    const titlePart = clean
      .replace(/[—–-]\s*(?:untuk(?:\s+menjawab)?\s+soal|for\s+questions?).*$/i, '')
      .trim();
    return {
      matched: true,
      title: titlePart || clean.slice(0, 120),
      rangeNumbers,
    };
  }

  // Pattern 2: "Perhatikan tabel berikut untuk soal nomor 1 - 3" / "Bacalah teks berikut untuk menjawab soal 4-6"
  const instrMatch = clean.match(
    /^(?:Perhatikan|Bacalah|Cermati|Simaklah|Amatilah|Read the following|The following).*(?:untuk(?:\s+menjawab)?\s+soal|for\s+questions?)\s*(?:no\.?|nomor)?\s*(.+)$/i
  );
  if (instrMatch) {
    const rangeNumbers = parseQuestionRangeText(instrMatch[1]);
    return {
      matched: true,
      title: clean.slice(0, 140),
      rangeNumbers,
    };
  }

  return { matched: false, title: '', rangeNumbers: [] };
}

function isDocumentSectionBoundary(line: string): boolean {
  const clean = stripOuterMarkdownEmphasis(line.replace(/^#{1,3}\s+/, ''));
  if (!clean) return false;
  if (/^(?:KUNCI\s+JAWABAN|ANSWER\s+KEY|PEMBAHASAN)\b/i.test(clean)) return true;
  if (/^(?:BAB|BAGIAN|CHAPTER|SECTION)\s+[A-Z0-9]+\b/i.test(clean)) return true;
  return false;
}

function isAnswerKeyHeader(line: string): boolean {
  const clean = stripOuterMarkdownEmphasis(line.replace(/^#{1,3}\s+/, ''));
  return /^(?:KUNCI\s+JAWABAN|KUNCI|ANSWER\s+KEY|PEMBAHASAN(?:\s+DAN\s+KUNCI)?)\b[:\s]*$/i.test(clean);
}

function parseAnswerKeySectionLines(lines: string[]): Map<number, string> {
  const keys = new Map<number, string>();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^\|[\s:|-]+\|$/.test(line)) continue;

    // Markdown table rows like | 1 | B | 2 | A, C | or | No | Kunci |
    if (line.startsWith('|')) {
      const cells = line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => stripOuterMarkdownEmphasis(c.trim()));
      for (let i = 0; i + 1 < cells.length; i += 2) {
        const num = Number(cells[i].replace(/[^\d]/g, ''));
        const val = cells[i + 1].trim();
        if (num > 0 && val && !/^(kunci|jawaban|answer)$/i.test(val)) {
          keys.set(num, val);
        }
      }
      continue;
    }

    // Multiple pairs on one line or single pair: "1. B   2. C" or "1. A, C" or "1) Benar"
    const multiMatches = Array.from(line.matchAll(/(?:^|\s)(\d{1,3})\s*[.):\-]\s*([^\d\n][^\n]*?)(?=\s+\d{1,3}\s*[.):\-]|$)/g));
    if (multiMatches.length > 0) {
      for (const m of multiMatches) {
        const num = Number(m[1]);
        const val = stripOuterMarkdownEmphasis(m[2].trim());
        if (num > 0 && val) keys.set(num, val);
      }
    }
  }

  return keys;
}

function buildQuestionFromLines(params: {
  qNumber: number;
  rawLines: string[];
  examId: string;
  orderIndex: number;
  narrativeId: string;
  answerKeyFromBottom?: string;
  imagesByToken: Map<string, string>;
}): { question: ParsedDocxQuestionDraft | null; warning?: string } {
  const { qNumber, rawLines, examId, orderIndex, narrativeId, answerKeyFromBottom, imagesByToken } = params;

  const { primaryImageUrl, cleanedLines } = extractFirstImageFromLines(rawLines, imagesByToken);

  // Extract inline key lines, explicit type hints, and option lines
  const promptLines: string[] = [];
  const optionEntries: Array<{ letter: string; text: string; markedCorrect: boolean }> = [];
  let inlineKey = '';
  let explicitWeight = 1;
  let explicitTypeHint: QuestionType | null = null;
  let insideMatchingTable = false;
  const matchingPairsFromTable: MatchingPair[] = [];

  for (let idx = 0; idx < cleanedLines.length; idx++) {
    const rawLine = cleanedLines[idx];
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (optionEntries.length === 0 && promptLines.length > 0 && promptLines[promptLines.length - 1] !== '') {
        promptLines.push('');
      }
      continue;
    }

    // Check explicit weight tag [Bobot: 2] or (Skor: 5)
    const weightMatch = trimmed.match(/[\[(](?:Bobot|Skor|Weight|Poin)\s*:\s*(\d+)[\])]/i);
    if (weightMatch) {
      explicitWeight = Math.max(1, Number(weightMatch[1]));
    }

    // Check explicit type tags
    if (/\[(PGK|PG\s*Kompleks|Kompleks)\]/i.test(trimmed)) explicitTypeHint = 'pg_kompleks';
    else if (/\[(BS|Benar\s*\/?\s*Salah|True\s*\/?\s*False)\]/i.test(trimmed)) explicitTypeHint = 'true_false';
    else if (/\[(Isian|FIB|Fill\s*in\s*the\s*Blank)\]/i.test(trimmed)) explicitTypeHint = 'fill_in_blank';
    else if (/\[(Menjodohkan|Matching|Mix\s*&?\s*Match)\]/i.test(trimmed)) explicitTypeHint = 'matching';
    else if (/\[(Urutan|Ordering)\]/i.test(trimmed)) explicitTypeHint = 'ordering';
    else if (/\[(Uraian\s*Panjang|Esai\s*Uraian|Uraian\s*Manual|Essay\s*Long)\]/i.test(trimmed)) {
      explicitTypeHint = 'esai_uraian';
    } else if (/\[(Esai|Uraian|Essay)\]/i.test(trimmed)) explicitTypeHint = 'esai';

    // Check inline Answer / Kunci line
    const keyLineMatch = trimmed.match(
      /^(?:\*{0,2})(?:Kunci(?:\s+Jawaban)?|Jawaban|Answer|Kata\s*Kunci)(?:\*{0,2})\s*:\s*(.+)$/i
    );
    if (keyLineMatch) {
      inlineKey = stripOuterMarkdownEmphasis(keyLineMatch[1]);
      continue;
    }

    // Check option line: "A. text", "(A) text", "*B. text", "**B. text**"
    const optMatch = trimmed.match(
      /^(\*)?(?:\*{0,2})\(?([A-Ha-h])\s*[.)]\s+(.+)$/
    );
    if (optMatch && (!trimmed.startsWith('(') || /^\([A-Ha-h]\)/.test(trimmed))) {
      const hasLeadingStar = Boolean(optMatch[1]);
      const letter = optMatch[2].toUpperCase();
      let optText = optMatch[3].trim();
      let markedCorrect = hasLeadingStar;

      if (/(\[benar\]|\[correct\]|\*|\(kunci\))$/i.test(optText)) {
        markedCorrect = true;
        optText = optText.replace(/(\[benar\]|\[correct\]|\*|\(kunci\))$/i, '').trim();
      }
      // Clean unbalanced trailing ** if the entire option was bolded as key marker
      if (trimmed.startsWith('**') && optText.endsWith('**')) {
        optText = optText.slice(0, -2).trim();
        markedCorrect = true;
      }

      optionEntries.push({ letter, text: optText, markedCorrect });
      continue;
    }

    // Continuation line for previous option if options already started (e.g. bilingual italic sub-line)
    if (optionEntries.length > 0 && !trimmed.startsWith('|')) {
      const prev = optionEntries[optionEntries.length - 1];
      prev.text = `${prev.text}\n${trimmed}`;
      continue;
    }

    // Collect potential matching table if explicitTypeHint === 'matching'
    if (explicitTypeHint === 'matching' && trimmed.startsWith('|')) {
      insideMatchingTable = true;
      if (!/^\|[\s:|-]+\|$/.test(trimmed)) {
        const cols = trimmed
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
        if (cols.length >= 2 && cols[0] && cols[1] && !/^(premis|kiri|left)$/i.test(cols[0])) {
          matchingPairsFromTable.push({
            id: `pair_${matchingPairsFromTable.length + 1}`,
            left: cols[0],
            right: cols[1],
          });
        }
      }
      continue;
    }

    if (!insideMatchingTable) {
      promptLines.push(
        rawLine
          .replace(/[\[(](?:Bobot|Skor|Weight|Poin)\s*:\s*\d+[\])]/gi, '')
          .replace(/\[(PGK|PG\s*Kompleks|Kompleks|BS|Benar\s*\/?\s*Salah|True\s*\/?\s*False|Isian|FIB|Fill\s*in\s*the\s*Blank|Menjodohkan|Matching|Mix\s*&?\s*Match|Urutan|Ordering|Uraian\s*Panjang|Esai\s*Uraian|Uraian\s*Manual|Essay\s*Long|Esai|Uraian|Essay)\]/gi, '')
          .trimEnd()
      );
    }
  }

  const prompt = promptLines.join('\n').trim();
  if (!prompt && !primaryImageUrl) return { question: null };

  const effectiveKey = (inlineKey || answerKeyFromBottom || '').trim();

  // Determine final question type
  let finalType: QuestionType = explicitTypeHint || 'pg';

  if (!explicitTypeHint) {
    if (optionEntries.length >= 2) {
      const isTrueFalseOpts =
        optionEntries.length === 2 &&
        optionEntries.every((o) => /^(benar|salah|true|false)$/i.test(o.text.trim()));
      const keyLetters = effectiveKey
        .toUpperCase()
        .split(/[\s,;dan&]+/)
        .filter((tok) => /^[A-H]$/.test(tok));
      const markedCount = optionEntries.filter((o) => o.markedCorrect).length;

      if (isTrueFalseOpts) {
        finalType = 'true_false';
      } else if (keyLetters.length > 1 || markedCount > 1) {
        finalType = 'pg_kompleks';
      } else {
        finalType = 'pg';
      }
    } else if (/^(benar|salah|true|false)$/i.test(effectiveKey)) {
      finalType = 'true_false';
    } else if (/\[\[blank\]\]|_{3,}/.test(prompt)) {
      finalType = 'fill_in_blank';
    } else {
      finalType = 'esai';
    }
  }

  // Build fields by question type
  if (finalType === 'pg' || finalType === 'pg_kompleks') {
    if (optionEntries.length < 2) {
      return {
        question: {
          id: generateId('q'),
          examId,
          narrativeId,
          orderIndex,
          type: 'esai',
          prompt,
          imageUrl: primaryImageUrl,
          options: [],
          correctOptionIds: [],
          essayKeywords: effectiveKey ? [effectiveKey] : [],
          weight: explicitWeight,
        },
        warning: `Soal No. ${qNumber} tidak memiliki opsi A/B/C/D, dialihkan otomatis menjadi tipe Esai.`,
      };
    }

    const opts = makeOpts(optionEntries.map((o) => o.text));
    const keyTokens = effectiveKey
      .toUpperCase()
      .split(/[\s,;dan&]+/)
      .filter((t) => /^[A-H]$/.test(t));

    let correctIds = keyTokens
      .map((ltr) => {
        const i = optionEntries.findIndex((o) => o.letter === ltr);
        return i >= 0 ? opts[i].id : null;
      })
      .filter((v): v is string => Boolean(v));

    if (correctIds.length === 0) {
      correctIds = optionEntries
        .map((o, idx) => (o.markedCorrect ? opts[idx].id : null))
        .filter((v): v is string => Boolean(v));
    }

    let warning: string | undefined;
    if (correctIds.length === 0) {
      correctIds = [opts[0].id];
      warning = `Soal No. ${qNumber} belum memiliki kunci jawaban eksplisit (sementara dipilih opsi A).`;
    }

    return {
      question: {
        id: generateId('q'),
        examId,
        narrativeId,
        orderIndex,
        type: correctIds.length > 1 || finalType === 'pg_kompleks' ? 'pg_kompleks' : 'pg',
        prompt,
        imageUrl: primaryImageUrl,
        options: opts,
        correctOptionIds: correctIds,
        essayKeywords: [],
        weight: explicitWeight,
      },
      warning,
    };
  }

  if (finalType === 'true_false') {
    const normalizedKey = effectiveKey.toLowerCase();
    const isFalse =
      normalizedKey === 'false' ||
      normalizedKey === 'salah' ||
      normalizedKey === 'f' ||
      normalizedKey === 's' ||
      (optionEntries.find((o) => o.markedCorrect)?.text.toLowerCase().includes('salah') ?? false) ||
      (optionEntries.find((o) => o.markedCorrect)?.text.toLowerCase().includes('false') ?? false);

    return {
      question: {
        id: generateId('q'),
        examId,
        narrativeId,
        orderIndex,
        type: 'true_false',
        prompt,
        imageUrl: primaryImageUrl,
        options: [
          { id: 'true', text: 'Benar' },
          { id: 'false', text: 'Salah' },
        ],
        correctOptionIds: [isFalse ? 'false' : 'true'],
        essayKeywords: [],
        weight: explicitWeight,
      },
      warning: !effectiveKey
        ? `Soal Benar/Salah No. ${qNumber} belum memiliki kunci jawaban (sementara dipilih Benar).`
        : undefined,
    };
  }

  if (finalType === 'fill_in_blank') {
    const keywords = effectiveKey
      ? effectiveKey.split(/[;|,]/).map((k) => k.trim()).filter(Boolean)
      : ['jawaban'];
    return {
      question: {
        id: generateId('q'),
        examId,
        narrativeId,
        orderIndex,
        type: 'fill_in_blank',
        prompt,
        imageUrl: primaryImageUrl,
        options: [],
        correctOptionIds: [],
        essayKeywords: keywords,
        weight: explicitWeight,
      },
      warning: !effectiveKey
        ? `Soal Isian No. ${qNumber} belum memiliki kunci jawaban.`
        : undefined,
    };
  }

  if (finalType === 'matching') {
    const pairs = [...matchingPairsFromTable];
    if (pairs.length === 0 && optionEntries.length > 0) {
      optionEntries.forEach((o, idx) => {
        const parts = o.text.split(/->|↔|=/).map((s) => s.trim());
        if (parts.length >= 2) {
          pairs.push({ id: `pair_${idx + 1}`, left: parts[0], right: parts.slice(1).join(' = ') });
        }
      });
    }
    return {
      question: {
        id: generateId('q'),
        examId,
        narrativeId,
        orderIndex,
        type: 'matching',
        prompt,
        imageUrl: primaryImageUrl,
        options: [],
        correctOptionIds: [],
        essayKeywords: [],
        matchingPairs: pairs,
        weight: explicitWeight,
      },
      warning:
        pairs.length < 2
          ? `Soal Menjodohkan No. ${qNumber} membutuhkan minimal 2 pasangan (tabel 2 kolom atau tanda ->).`
          : undefined,
    };
  }

  if (finalType === 'ordering') {
    const opts = makeOpts(optionEntries.map((o) => o.text));
    return {
      question: {
        id: generateId('q'),
        examId,
        narrativeId,
        orderIndex,
        type: 'ordering',
        prompt,
        imageUrl: primaryImageUrl,
        options: opts,
        correctOptionIds: opts.map((o) => o.id),
        essayKeywords: [],
        weight: explicitWeight,
      },
    };
  }

  // Esai Singkat & Esai Uraian Panjang
  const essayKeywords = effectiveKey
    ? effectiveKey.split(/[;,]/).map((k) => k.trim()).filter(Boolean)
    : [];
  return {
    question: {
      id: generateId('q'),
      examId,
      narrativeId,
      orderIndex,
      type: finalType === 'esai_uraian' ? 'esai_uraian' : 'esai',
      prompt,
      imageUrl: primaryImageUrl,
      options: [],
      correctOptionIds: [],
      essayKeywords,
      weight: explicitWeight,
    },
  };
}

export async function parseDocxExamFile(
  file: File,
  examId: string,
  startOrderIndex: number
): Promise<DocxParseResult> {
  const arrayBuffer = await file.arrayBuffer();
  const mammothResult = await mammoth.convertToHtml(
    { arrayBuffer },
    { includeDefaultStyleMap: true }
  );

  // Extract any fallback Word TextBoxes (<w:txbxContent>) missed by mammoth
  const plainProbe = mammothResult.value.replace(/<[^>]+>/g, ' ');
  const fallbackBoxHtml = await extractFallbackTextBoxHtml(arrayBuffer, plainProbe);
  const combinedHtml = fallbackBoxHtml
    ? `${fallbackBoxHtml}\n${mammothResult.value}`
    : mammothResult.value;

  const { htmlWithTokens, imagesByToken } = await extractAndCompressHtmlImages(combinedHtml);
  const richMarkdown = convertTsvTablesInText(convertHtmlToRichMarkdown(htmlWithTokens));

  const lines = richMarkdown.split('\n');

  // Step 1: Locate bottom KUNCI JAWABAN section if present
  let keySectionStart = -1;
  for (let i = 0; i < lines.length; i++) {
    if (isAnswerKeyHeader(lines[i])) {
      keySectionStart = i;
      break;
    }
  }

  const contentLines = keySectionStart >= 0 ? lines.slice(0, keySectionStart) : lines;
  const answerKeyLines = keySectionStart >= 0 ? lines.slice(keySectionStart + 1) : [];
  const bottomAnswerKeys = parseAnswerKeySectionLines(answerKeyLines);

  // Step 2: Walk contentLines to segment Stimulus/Wacana blocks and numbered Question blocks
  interface RawStimulus {
    id: string;
    title: string;
    lines: string[];
    rangeNumbers: number[];
  }
  interface RawQuestion {
    qNumber: number;
    lines: string[];
    stimulusId: string;
  }

  const rawStimuli: RawStimulus[] = [];
  const rawQuestions: RawQuestion[] = [];

  let activeStimulus: RawStimulus | null = null;
  let activeAutoStimulusId = '';
  let activeQuestion: RawQuestion | null = null;
  let mode: 'idle' | 'stimulus' | 'question' = 'idle';

  const flushStimulus = () => {
    if (activeStimulus) {
      rawStimuli.push(activeStimulus);
      activeStimulus = null;
    }
  };
  const flushQuestion = () => {
    if (activeQuestion) {
      rawQuestions.push(activeQuestion);
      activeQuestion = null;
    }
  };

  for (let i = 0; i < contentLines.length; i++) {
    const line = contentLines[i];
    const trimmed = line.trim();

    if (isDocumentSectionBoundary(trimmed)) {
      flushQuestion();
      flushStimulus();
      activeAutoStimulusId = '';
      mode = 'idle';
      continue;
    }

    // Check Stimulus / Wacana start
    const stimCheck = isStimulusHeaderLine(trimmed);
    if (stimCheck.matched) {
      flushQuestion();
      flushStimulus();
      const newId = generateId('nar');
      activeStimulus = {
        id: newId,
        title: stimCheck.title,
        lines: [],
        rangeNumbers: stimCheck.rangeNumbers,
      };
      activeAutoStimulusId = stimCheck.rangeNumbers.length === 0 ? newId : '';
      mode = 'stimulus';
      continue;
    }

    // Check Question start: "1. Pertanyaan..." or "**1.** Pertanyaan..." or "No. 1. Pertanyaan..."
    const qMatch = trimmed.match(/^(?:\*{0,2})(?:Soal\s+|No\.?\s*)?(\d{1,3})\s*[.)]\s+(.+)$/i);
    if (qMatch) {
      const qNum = Number(qMatch[1]);
      const restText = stripOuterMarkdownEmphasis(qMatch[2]);
      // Avoid misclassifying a numbered list inside an ongoing Stimulus unless:
      // - we're not in stimulus mode, OR
      // - the stimulus explicitly targets this qNum, OR
      // - lookahead within 6 lines shows options A. / B. or this is qNum === rawQuestions.length + 1
      let looksLikeRealQuestion = mode !== 'stimulus';
      if (mode === 'stimulus' && activeStimulus) {
        const targetsThis = activeStimulus.rangeNumbers.includes(qNum);
        const isNextExpected = qNum === rawQuestions.length + 1;
        let hasOptionSoon = false;
        for (let k = i + 1; k < Math.min(lines.length, i + 8); k++) {
          if (/^\*{0,2}\(?[A-Ha-h][.)]\s+/.test(contentLines[k]?.trim() || '')) {
            hasOptionSoon = true;
            break;
          }
        }
        looksLikeRealQuestion = targetsThis || isNextExpected || hasOptionSoon;
      }

      if (looksLikeRealQuestion && qNum > 0) {
        flushStimulus();
        flushQuestion();
        activeQuestion = {
          qNumber: qNum,
          lines: [restText],
          stimulusId: activeAutoStimulusId,
        };
        mode = 'question';
        continue;
      }
    }

    if (mode === 'stimulus' && activeStimulus) {
      activeStimulus.lines.push(line);
    } else if (mode === 'question' && activeQuestion) {
      activeQuestion.lines.push(line);
    }
  }

  flushQuestion();
  flushStimulus();

  // Step 3: Resolve Narratives & bind question numbers
  const narrativesPreview: DocxStimulusPreview[] = [];
  const qNumToStimulusId = new Map<number, string>();

  for (const st of rawStimuli) {
    const { primaryImageUrl, cleanedLines } = extractFirstImageFromLines(st.lines, imagesByToken);
    const content = cleanedLines.join('\n').trim();
    if (!content && !primaryImageUrl) continue;

    for (const qNum of st.rangeNumbers) {
      qNumToStimulusId.set(qNum, st.id);
    }

    narrativesPreview.push({
      narrative: {
        id: st.id,
        examId,
        title: st.title.slice(0, 200),
        content,
        imageUrl: primaryImageUrl,
        videoUrl: '',
      },
      linkedQuestionNumbers: st.rangeNumbers,
    });
  }

  // Step 4: Convert rawQuestions into ParsedDocxQuestionDraft
  const parsedQuestions: ParsedDocxQuestionDraft[] = [];
  const warnings: string[] = [];
  let order = startOrderIndex;

  for (const rq of rawQuestions) {
    const resolvedNarrativeId = qNumToStimulusId.get(rq.qNumber) || rq.stimulusId || '';

    // Track auto-linked questions on narrative preview if range was empty
    if (resolvedNarrativeId) {
      const targetPreview = narrativesPreview.find((n) => n.narrative.id === resolvedNarrativeId);
      if (targetPreview && !targetPreview.linkedQuestionNumbers.includes(rq.qNumber)) {
        targetPreview.linkedQuestionNumbers.push(rq.qNumber);
      }
    }

    const built = buildQuestionFromLines({
      qNumber: rq.qNumber,
      rawLines: rq.lines,
      examId,
      orderIndex: order++,
      narrativeId: resolvedNarrativeId,
      answerKeyFromBottom: bottomAnswerKeys.get(rq.qNumber),
      imagesByToken,
    });

    if (built.question) {
      parsedQuestions.push(built.question);
    }
    if (built.warning) {
      warnings.push(built.warning);
    }
  }

  if (parsedQuestions.length === 0 && narrativesPreview.length === 0) {
    warnings.push(
      'Tidak ditemukan butir soal bernomor (1., 2., ...) atau Stimulus/Wacana pada file .docx ini. Periksa penomoran soal atau unduh contoh format .docx.'
    );
  }

  return {
    narratives: narrativesPreview,
    questions: parsedQuestions,
    warnings,
    rawMarkdownPreview: richMarkdown,
  };
}

/**
 * Generates a downloadable sample .docx exam file containing Stimulus + Table,
 * bilingual text, PG, PG Kompleks, Benar/Salah, Isian, Esai, and Kunci Jawaban.
 */
export async function downloadSampleExamDocx(): Promise<void> {
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            children: [
              new TextRun({
                text: 'BAB 1 · Sains dan Pengukurannya / Science and Measurement',
                bold: true,
                size: 26,
                color: '1E4E8C',
              }),
            ],
          }),
          new Paragraph({ text: '' }),
          // Stimulus callout as 1x1 box with inner data table (just like Word)
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: {
              left: { style: BorderStyle.SINGLE, size: 18, color: '1E4E8C' },
              top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
              right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
            },
            rows: [
              new TableRow({
                children: [
                  new TableCell({
                    children: [
                      new Paragraph({
                        spacing: { after: 100 },
                        children: [
                          new TextRun({
                            text: 'STIMULUS 1 · Narasi dan Tabel — untuk soal 1–2',
                            bold: true,
                            color: '1E4E8C',
                          }),
                        ],
                      }),
                      new Paragraph({
                        spacing: { after: 80 },
                        children: [
                          new TextRun(
                            'Tono ingin mengetahui pengaruh banyaknya pupuk terhadap tinggi tanaman tomat. Ia menyiapkan empat pot identik dengan tanah yang sama, masing-masing ditanami satu bibit tomat, dan diletakkan di tempat yang mendapat sinar matahari sama banyak. Setelah 3 minggu, Tono mengukur tinggi tanaman.'
                          ),
                        ],
                      }),
                      new Paragraph({
                        spacing: { after: 120 },
                        children: [
                          new TextRun({
                            text: 'Tono wants to find out the effect of the amount of fertiliser on the height of tomato plants.',
                            italics: true,
                          }),
                        ],
                      }),
                      new Table({
                        width: { size: 100, type: WidthType.PERCENTAGE },
                        rows: [
                          new TableRow({
                            children: [
                              new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: 'Pot', bold: true })] })] }),
                              new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: 'Pupuk / Fertiliser (g)', bold: true })] })] }),
                              new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: 'Tinggi tanaman (cm)', bold: true })] })] }),
                            ],
                          }),
                          new TableRow({
                            children: [
                              new TableCell({ children: [new Paragraph('A')] }),
                              new TableCell({ children: [new Paragraph('0')] }),
                              new TableCell({ children: [new Paragraph('12')] }),
                            ],
                          }),
                          new TableRow({
                            children: [
                              new TableCell({ children: [new Paragraph('B')] }),
                              new TableCell({ children: [new Paragraph('5')] }),
                              new TableCell({ children: [new Paragraph('18')] }),
                            ],
                          }),
                          new TableRow({
                            children: [
                              new TableCell({ children: [new Paragraph('C')] }),
                              new TableCell({ children: [new Paragraph('10')] }),
                              new TableCell({ children: [new Paragraph('25')] }),
                            ],
                          }),
                          new TableRow({
                            children: [
                              new TableCell({ children: [new Paragraph('D')] }),
                              new TableCell({ children: [new Paragraph('15')] }),
                              new TableCell({ children: [new Paragraph('31')] }),
                            ],
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
          new Paragraph({ text: '' }),
          new Paragraph('1. Variabel bebas (independent variable) pada percobaan Tono adalah ....'),
          new Paragraph('A. tinggi tanaman (plant height)'),
          new Paragraph('B. banyaknya pupuk (amount of fertiliser)'),
          new Paragraph('C. jenis tanah (type of soil)'),
          new Paragraph('D. banyaknya sinar matahari (amount of sunlight)'),
          new Paragraph({ text: '' }),
          new Paragraph('2. [PGK] Berdasarkan tabel hasil pengamatan Tono, pernyataan berikut yang benar adalah ....'),
          new Paragraph('A. Pot D menghasilkan tanaman tertinggi yaitu 31 cm'),
          new Paragraph('B. Penambahan pupuk cenderung meningkatkan tinggi tanaman'),
          new Paragraph('C. Pot A tidak mengalami pertumbuhan sama sekali'),
          new Paragraph('D. Setiap penambahan 5 g pupuk selalu menambah tinggi tepat 5 cm'),
          new Paragraph({ text: '' }),
          new Paragraph('3. [Benar/Salah] Variabel kontrol dalam percobaan di atas meliputi jenis tanah dan intensitas sinar matahari.'),
          new Paragraph('Kunci: Benar'),
          new Paragraph({ text: '' }),
          new Paragraph('4. Satuan SI untuk besaran panjang adalah ____.'),
          new Paragraph('Kunci: meter'),
          new Paragraph({ text: '' }),
          new Paragraph('5. [Esai] Jelaskan kesimpulan percobaan pengaruh pupuk terhadap pertumbuhan tanaman tomat!'),
          new Paragraph('Kunci: semakin banyak pupuk, tinggi tanaman meningkat'),
          new Paragraph({ text: '' }),
          new Paragraph({
            alignment: AlignmentType.LEFT,
            children: [new TextRun({ text: 'KUNCI JAWABAN', bold: true })],
          }),
          new Paragraph('1. B'),
          new Paragraph('2. A, B'),
          new Paragraph('3. Benar'),
          new Paragraph('4. meter'),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Contoh_Format_Soal_CBT_MDC.docx';
  a.click();
  URL.revokeObjectURL(url);
}
