import { MatchingPair, Question, QuestionOption, QuestionType } from '../types/database';
import { generateId } from './crypto';

export type QuizSourceFormat =
  | 'auto'
  | 'examview'
  | 'blackboard'
  | 'moodle_xml'
  | 'moodle_gift'
  | 'aiken';

export type ParsedQuestionDraft = Omit<Question, 'createdAt' | 'updatedAt'>;

export interface QuizParseResult {
  detectedFormat: Exclude<QuizSourceFormat, 'auto'>;
  questions: ParsedQuestionDraft[];
  warnings: string[];
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim();
}

function makeOpts(texts: string[]): QuestionOption[] {
  return texts.map((text, idx) => ({
    id: `opt_${String.fromCharCode(97 + idx)}_${idx}`,
    text: text.trim(),
  }));
}

function parseAiken(text: string, examId: string, startIndex: number): ParsedQuestionDraft[] {
  const blocks = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const result: ParsedQuestionDraft[] = [];
  let order = startIndex;

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 3) continue;

    const answerLine = lines.find((l) => /^ANSWER\s*:/i.test(l));
    if (!answerLine) continue;

    const answerCode = answerLine.replace(/^ANSWER\s*:/i, '').trim().toUpperCase();
    const optionLines: Array<{ letter: string; text: string }> = [];
    const promptLines: string[] = [];

    for (const line of lines) {
      if (line === answerLine) continue;
      const optMatch = line.match(/^([A-H])[.)]\s+(.+)$/i);
      if (optMatch) {
        optionLines.push({ letter: optMatch[1].toUpperCase(), text: optMatch[2].trim() });
      } else if (optionLines.length === 0) {
        promptLines.push(line);
      }
    }

    if (promptLines.length === 0 || optionLines.length < 2) continue;
    const opts = makeOpts(optionLines.map((o) => o.text));
    const answerLetters = answerCode.split(/[\s,]+/).filter(Boolean);
    const correctIds = answerLetters
      .map((ltr) => {
        const idx = optionLines.findIndex((o) => o.letter === ltr);
        return idx >= 0 ? opts[idx].id : null;
      })
      .filter((v): v is string => Boolean(v));

    result.push({
      id: generateId('q'),
      examId,
      narrativeId: '',
      orderIndex: order++,
      type: correctIds.length > 1 ? 'pg_kompleks' : 'pg',
      prompt: promptLines.join('\n'),
      imageUrl: '',
      options: opts,
      correctOptionIds: correctIds.length > 0 ? correctIds : [opts[0].id],
      essayKeywords: [],
      weight: 1,
    });
  }

  return result;
}

function parseBlackboardTab(text: string, examId: string, startIndex: number): ParsedQuestionDraft[] {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const result: ParsedQuestionDraft[] = [];
  let order = startIndex;

  for (const line of lines) {
    const cols = line.split('\t').map((c) => c.trim());
    if (cols.length < 2) continue;
    const code = cols[0].toUpperCase();
    const prompt = stripHtmlTags(cols[1]);
    if (!prompt) continue;

    if (code === 'MC' || code === 'MA') {
      const optTexts: string[] = [];
      const correctIndices: number[] = [];
      for (let i = 2; i < cols.length; i += 2) {
        const optText = stripHtmlTags(cols[i] || '');
        const status = (cols[i + 1] || '').toLowerCase();
        if (!optText) continue;
        const idx = optTexts.length;
        optTexts.push(optText);
        if (status === 'correct' || status === 'true' || status === '1') {
          correctIndices.push(idx);
        }
      }
      if (optTexts.length < 2) continue;
      const opts = makeOpts(optTexts);
      const correctIds = correctIndices.map((idx) => opts[idx].id);
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: code === 'MA' || correctIds.length > 1 ? 'pg_kompleks' : 'pg',
        prompt,
        imageUrl: '',
        options: opts,
        correctOptionIds: correctIds.length > 0 ? correctIds : [opts[0].id],
        essayKeywords: [],
        weight: 1,
      });
    } else if (code === 'TF') {
      const ans = (cols[2] || 'true').toLowerCase();
      const isTrue = ans === 'true' || ans === 't' || ans === 'benar';
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: 'true_false',
        prompt,
        imageUrl: '',
        options: [
          { id: 'true', text: 'Benar' },
          { id: 'false', text: 'Salah' },
        ],
        correctOptionIds: [isTrue ? 'true' : 'false'],
        essayKeywords: [],
        weight: 1,
      });
    } else if (code === 'FIB' || code === 'FIB_PLUS') {
      const blanks = cols.slice(2).map(stripHtmlTags).filter(Boolean);
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: 'fill_in_blank',
        prompt,
        imageUrl: '',
        options: [],
        correctOptionIds: [],
        essayKeywords: blanks.length > 0 ? blanks : ['jawaban'],
        weight: 1,
      });
    } else if (code === 'MAT') {
      const pairs: MatchingPair[] = [];
      for (let i = 2; i < cols.length; i += 2) {
        const left = stripHtmlTags(cols[i] || '');
        const right = stripHtmlTags(cols[i + 1] || '');
        if (left && right) {
          pairs.push({ id: `pair_${pairs.length + 1}`, left, right });
        }
      }
      if (pairs.length >= 2) {
        result.push({
          id: generateId('q'),
          examId,
          narrativeId: '',
          orderIndex: order++,
          type: 'matching',
          prompt,
          imageUrl: '',
          options: [],
          correctOptionIds: [],
          essayKeywords: [],
          matchingPairs: pairs,
          weight: 1,
        });
      }
    } else if (code === 'ORD') {
      const items = cols.slice(2).map(stripHtmlTags).filter(Boolean);
      if (items.length >= 2) {
        const opts = makeOpts(items);
        result.push({
          id: generateId('q'),
          examId,
          narrativeId: '',
          orderIndex: order++,
          type: 'ordering',
          prompt,
          imageUrl: '',
          options: opts,
          correctOptionIds: opts.map((o) => o.id),
          essayKeywords: [],
          weight: 1,
        });
      }
    } else if (code === 'ESS' || code === 'SR') {
      const keywords = cols.slice(2).map(stripHtmlTags).filter(Boolean);
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: 'esai',
        prompt,
        imageUrl: '',
        options: [],
        correctOptionIds: [],
        essayKeywords: keywords,
        weight: 1,
      });
    }
  }

  return result;
}

function parseExamViewText(text: string, examId: string, startIndex: number): ParsedQuestionDraft[] {
  const normalized = text.replace(/\r\n/g, '\n');
  // Split by numbered question headers like "1. " or "1) "
  const chunks = normalized.split(/(?=^\s*\d+[.)]\s+)/m).map((c) => c.trim()).filter(Boolean);
  const result: ParsedQuestionDraft[] = [];
  let order = startIndex;

  for (const chunk of chunks) {
    const lines = chunk.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;

    const firstLine = lines[0].replace(/^\d+[.)]\s+/, '').trim();
    const ansLine = lines.find((l) => /^ANS\s*:/i.test(l));
    if (!ansLine) continue;

    const ansRaw = ansLine.replace(/^ANS\s*:/i, '').trim();
    const promptParts: string[] = [firstLine];
    const optList: Array<{ letter: string; text: string }> = [];

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (/^(ANS|PTS|DIF|REF|TOP|OBJ|KEY|STA|NAT)\s*:/i.test(line)) continue;
      const optMatch = line.match(/^([a-hA-H])[.)]\s+(.+)$/);
      if (optMatch) {
        optList.push({ letter: optMatch[1].toUpperCase(), text: optMatch[2].trim() });
      } else if (optList.length === 0) {
        promptParts.push(line);
      }
    }

    const prompt = promptParts.join('\n').trim();
    const upperAns = ansRaw.toUpperCase();

    if (upperAns === 'T' || upperAns === 'F' || upperAns === 'TRUE' || upperAns === 'FALSE') {
      const isTrue = upperAns === 'T' || upperAns === 'TRUE';
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: 'true_false',
        prompt,
        imageUrl: '',
        options: [
          { id: 'true', text: 'Benar' },
          { id: 'false', text: 'Salah' },
        ],
        correctOptionIds: [isTrue ? 'true' : 'false'],
        essayKeywords: [],
        weight: 1,
      });
    } else if (optList.length >= 2) {
      const opts = makeOpts(optList.map((o) => o.text));
      const letters = upperAns.split(/[\s,]+/).filter(Boolean);
      const correctIds = letters
        .map((ltr) => {
          const idx = optList.findIndex((o) => o.letter === ltr);
          return idx >= 0 ? opts[idx].id : null;
        })
        .filter((v): v is string => Boolean(v));
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: correctIds.length > 1 ? 'pg_kompleks' : 'pg',
        prompt,
        imageUrl: '',
        options: opts,
        correctOptionIds: correctIds.length > 0 ? correctIds : [opts[0].id],
        essayKeywords: [],
        weight: 1,
      });
    } else if (prompt.includes('___')) {
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: 'fill_in_blank',
        prompt,
        imageUrl: '',
        options: [],
        correctOptionIds: [],
        essayKeywords: ansRaw.split(',').map((s) => s.trim()).filter(Boolean),
        weight: 1,
      });
    } else {
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: 'esai',
        prompt,
        imageUrl: '',
        options: [],
        correctOptionIds: [],
        essayKeywords: ansRaw.split(',').map((s) => s.trim()).filter(Boolean),
        weight: 1,
      });
    }
  }

  return result;
}

function parseMoodleGift(text: string, examId: string, startIndex: number): ParsedQuestionDraft[] {
  const blocks = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter((b) => b && !b.startsWith('//'));

  const result: ParsedQuestionDraft[] = [];
  let order = startIndex;

  for (const block of blocks) {
    const cleaned = block.replace(/^::[^:]+::\s*/, '').trim();
    const braceMatch = cleaned.match(/^([\s\S]*?)\{([\s\S]*)\}([\s\S]*)$/);
    if (!braceMatch) continue;

    const before = braceMatch[1].trim();
    const body = braceMatch[2].trim();
    const after = braceMatch[3].trim();
    const fullPrompt = after ? `${before} ___ ${after}` : before;

    if (/^(T|TRUE|F|FALSE)$/i.test(body)) {
      const isTrue = /^(T|TRUE)$/i.test(body);
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: 'true_false',
        prompt: fullPrompt,
        imageUrl: '',
        options: [
          { id: 'true', text: 'Benar' },
          { id: 'false', text: 'Salah' },
        ],
        correctOptionIds: [isTrue ? 'true' : 'false'],
        essayKeywords: [],
        weight: 1,
      });
      continue;
    }

    if (body === '') {
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: 'esai',
        prompt: fullPrompt,
        imageUrl: '',
        options: [],
        correctOptionIds: [],
        essayKeywords: [],
        weight: 1,
      });
      continue;
    }

    // Matching in GIFT: =Left -> Right
    if (body.includes('->')) {
      const pairLines = body
        .split('=')
        .map((s) => s.trim())
        .filter(Boolean);
      const pairs: MatchingPair[] = [];
      for (const line of pairLines) {
        const [l, r] = line.split('->').map((x) => x.replace(/#.*$/, '').trim());
        if (l && r) pairs.push({ id: `pair_${pairs.length + 1}`, left: l, right: r });
      }
      if (pairs.length >= 2) {
        result.push({
          id: generateId('q'),
          examId,
          narrativeId: '',
          orderIndex: order++,
          type: 'matching',
          prompt: fullPrompt,
          imageUrl: '',
          options: [],
          correctOptionIds: [],
          essayKeywords: [],
          matchingPairs: pairs,
          weight: 1,
        });
      }
      continue;
    }

    // Multiple choice or short answer (=Correct ~Wrong)
    const tokens = body.match(/([=~])([^=~]+)/g) || [];
    const hasWrong = tokens.some((t) => t.startsWith('~'));
    if (!hasWrong && tokens.length > 0) {
      const answers = tokens.map((t) => t.slice(1).replace(/#.*$/, '').trim()).filter(Boolean);
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: 'fill_in_blank',
        prompt: fullPrompt.includes('___') ? fullPrompt : `${fullPrompt} ___`,
        imageUrl: '',
        options: [],
        correctOptionIds: [],
        essayKeywords: [answers.join('|')],
        weight: 1,
      });
    } else if (tokens.length >= 2) {
      const optTexts: string[] = [];
      const correctIdx: number[] = [];
      tokens.forEach((tok) => {
        const isCorrect = tok.startsWith('=');
        const val = tok.slice(1).replace(/#.*$/, '').trim();
        if (!val) return;
        if (isCorrect) correctIdx.push(optTexts.length);
        optTexts.push(val);
      });
      const opts = makeOpts(optTexts);
      const correctIds = correctIdx.map((idx) => opts[idx].id);
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: correctIds.length > 1 ? 'pg_kompleks' : 'pg',
        prompt: fullPrompt,
        imageUrl: '',
        options: opts,
        correctOptionIds: correctIds.length > 0 ? correctIds : [opts[0].id],
        essayKeywords: [],
        weight: 1,
      });
    }
  }

  return result;
}

function parseXmlFormats(
  xmlText: string,
  examId: string,
  startIndex: number
): { questions: ParsedQuestionDraft[]; format: 'moodle_xml' | 'examview' | 'blackboard' } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  const result: ParsedQuestionDraft[] = [];
  let order = startIndex;

  // 1. Moodle XML (<quiz><question type="...">)
  const moodleQuestions = Array.from(doc.querySelectorAll('quiz > question'));
  if (moodleQuestions.length > 0) {
    for (const qEl of moodleQuestions) {
      const mType = (qEl.getAttribute('type') || '').toLowerCase();
      if (mType === 'category') continue;
      const qTextEl = qEl.querySelector('questiontext > text');
      const prompt = stripHtmlTags(qTextEl?.textContent || '');
      if (!prompt) continue;

      if (mType === 'truefalse') {
        const answers = Array.from(qEl.querySelectorAll('answer'));
        const correctEl = answers.find((a) => Number(a.getAttribute('fraction') || 0) > 0);
        const isTrue = (correctEl?.querySelector('text')?.textContent || 'true')
          .toLowerCase()
          .includes('true');
        result.push({
          id: generateId('q'),
          examId,
          narrativeId: '',
          orderIndex: order++,
          type: 'true_false',
          prompt,
          imageUrl: '',
          options: [
            { id: 'true', text: 'Benar' },
            { id: 'false', text: 'Salah' },
          ],
          correctOptionIds: [isTrue ? 'true' : 'false'],
          essayKeywords: [],
          weight: 1,
        });
      } else if (mType === 'matching') {
        const subQs = Array.from(qEl.querySelectorAll('subquestion'));
        const pairs: MatchingPair[] = [];
        subQs.forEach((sq, idx) => {
          const left = stripHtmlTags(sq.querySelector('text')?.textContent || '');
          const right = stripHtmlTags(sq.querySelector('answer > text')?.textContent || '');
          if (left && right) pairs.push({ id: `pair_${idx + 1}`, left, right });
        });
        if (pairs.length >= 2) {
          result.push({
            id: generateId('q'),
            examId,
            narrativeId: '',
            orderIndex: order++,
            type: 'matching',
            prompt,
            imageUrl: '',
            options: [],
            correctOptionIds: [],
            essayKeywords: [],
            matchingPairs: pairs,
            weight: 1,
          });
        }
      } else if (mType === 'shortanswer') {
        const answers = Array.from(qEl.querySelectorAll('answer > text'))
          .map((t) => stripHtmlTags(t.textContent || ''))
          .filter(Boolean);
        result.push({
          id: generateId('q'),
          examId,
          narrativeId: '',
          orderIndex: order++,
          type: 'fill_in_blank',
          prompt: prompt.includes('___') ? prompt : `${prompt} ___`,
          imageUrl: '',
          options: [],
          correctOptionIds: [],
          essayKeywords: [answers.join('|') || 'jawaban'],
          weight: 1,
        });
      } else if (mType === 'essay') {
        result.push({
          id: generateId('q'),
          examId,
          narrativeId: '',
          orderIndex: order++,
          type: 'esai',
          prompt,
          imageUrl: '',
          options: [],
          correctOptionIds: [],
          essayKeywords: [],
          weight: 1,
        });
      } else {
        // multichoice
        const answers = Array.from(qEl.querySelectorAll('answer'));
        const optTexts: string[] = [];
        const correctIndices: number[] = [];
        answers.forEach((a) => {
          const txt = stripHtmlTags(a.querySelector('text')?.textContent || '');
          if (!txt) return;
          if (Number(a.getAttribute('fraction') || 0) > 0) {
            correctIndices.push(optTexts.length);
          }
          optTexts.push(txt);
        });
        if (optTexts.length >= 2) {
          const opts = makeOpts(optTexts);
          const correctIds = correctIndices.map((idx) => opts[idx].id);
          const singleAttr = qEl.querySelector('single')?.textContent;
          const isComplex = singleAttr === 'false' || correctIds.length > 1;
          result.push({
            id: generateId('q'),
            examId,
            narrativeId: '',
            orderIndex: order++,
            type: isComplex ? 'pg_kompleks' : 'pg',
            prompt,
            imageUrl: '',
            options: opts,
            correctOptionIds: correctIds.length > 0 ? correctIds : [opts[0].id],
            essayKeywords: [],
            weight: 1,
          });
        }
      }
    }
    return { questions: result, format: 'moodle_xml' };
  }

  // 2. ExamView XML (<question> with <text> / <choice> / <answer>)
  const evQuestions = Array.from(doc.querySelectorAll('question'));
  if (evQuestions.length > 0) {
    for (const qEl of evQuestions) {
      const prompt = stripHtmlTags(
        qEl.querySelector('text, prompt, stem')?.textContent || ''
      );
      if (!prompt) continue;
      const choices = Array.from(qEl.querySelectorAll('choice, option'));
      const ansText = (qEl.querySelector('answer')?.textContent || '').trim().toUpperCase();

      if (choices.length >= 2) {
        const optTexts = choices.map((c) => stripHtmlTags(c.textContent || ''));
        const opts = makeOpts(optTexts);
        const correctIndices: number[] = [];
        choices.forEach((c, idx) => {
          if (c.getAttribute('correct') === 'true') correctIndices.push(idx);
        });
        if (correctIndices.length === 0 && ansText) {
          ansText.split(/[\s,]+/).forEach((ltr) => {
            const idx = ltr.charCodeAt(0) - 65;
            if (idx >= 0 && idx < opts.length) correctIndices.push(idx);
          });
        }
        const correctIds = correctIndices.map((idx) => opts[idx].id);
        result.push({
          id: generateId('q'),
          examId,
          narrativeId: '',
          orderIndex: order++,
          type: correctIds.length > 1 ? 'pg_kompleks' : 'pg',
          prompt,
          imageUrl: '',
          options: opts,
          correctOptionIds: correctIds.length > 0 ? correctIds : [opts[0].id],
          essayKeywords: [],
          weight: 1,
        });
      } else if (ansText === 'T' || ansText === 'F' || ansText === 'TRUE' || ansText === 'FALSE') {
        const isTrue = ansText === 'T' || ansText === 'TRUE';
        result.push({
          id: generateId('q'),
          examId,
          narrativeId: '',
          orderIndex: order++,
          type: 'true_false',
          prompt,
          imageUrl: '',
          options: [
            { id: 'true', text: 'Benar' },
            { id: 'false', text: 'Salah' },
          ],
          correctOptionIds: [isTrue ? 'true' : 'false'],
          essayKeywords: [],
          weight: 1,
        });
      }
    }
    return { questions: result, format: 'examview' };
  }

  // 3. Blackboard / IMS QTI XML (<item>)
  const qtiItems = Array.from(doc.querySelectorAll('item'));
  for (const item of qtiItems) {
    const promptEl = item.querySelector('presentation > material > mattext, flow > material > mattext');
    const prompt = stripHtmlTags(promptEl?.textContent || '');
    if (!prompt) continue;

    const labels = Array.from(item.querySelectorAll('response_label'));
    const correctIdAttr =
      item.querySelector('respcondition varequal')?.textContent?.trim() || '';

    if (labels.length >= 2) {
      const optTexts: string[] = [];
      let matchedIndex = 0;
      labels.forEach((lbl, idx) => {
        const ident = lbl.getAttribute('ident') || '';
        if (ident && ident === correctIdAttr) matchedIndex = idx;
        optTexts.push(stripHtmlTags(lbl.querySelector('mattext')?.textContent || ''));
      });
      const opts = makeOpts(optTexts);
      result.push({
        id: generateId('q'),
        examId,
        narrativeId: '',
        orderIndex: order++,
        type: 'pg',
        prompt,
        imageUrl: '',
        options: opts,
        correctOptionIds: [opts[matchedIndex]?.id || opts[0].id],
        essayKeywords: [],
        weight: 1,
      });
    }
  }

  return { questions: result, format: 'blackboard' };
}

export function parseQuizGeneratorContent(
  rawText: string,
  format: QuizSourceFormat,
  examId: string,
  startOrderIndex: number
): QuizParseResult {
  const trimmed = rawText.trim();
  const warnings: string[] = [];
  if (!trimmed) {
    return {
      detectedFormat: 'aiken',
      questions: [],
      warnings: ['Konten file atau teks masih kosong.'],
    };
  }

  let effectiveFormat = format;
  if (effectiveFormat === 'auto') {
    if (trimmed.startsWith('<') && trimmed.includes('<quiz')) {
      effectiveFormat = 'moodle_xml';
    } else if (trimmed.startsWith('<') && (trimmed.includes('<questestinterop') || trimmed.includes('<item'))) {
      effectiveFormat = 'blackboard';
    } else if (trimmed.startsWith('<')) {
      effectiveFormat = 'examview';
    } else if (/^(MC|MA|TF|FIB|FIB_PLUS|MAT|ORD|ESS|SR)\t/m.test(trimmed)) {
      effectiveFormat = 'blackboard';
    } else if (/^ANS\s*:/im.test(trimmed)) {
      effectiveFormat = 'examview';
    } else if (/\{[\s\S]*?[=~TF]/m.test(trimmed) || /^::/m.test(trimmed)) {
      effectiveFormat = 'moodle_gift';
    } else {
      effectiveFormat = 'aiken';
    }
  }

  let questions: ParsedQuestionDraft[] = [];

  if (effectiveFormat === 'moodle_xml' || (trimmed.startsWith('<') && effectiveFormat !== 'moodle_gift')) {
    const parsed = parseXmlFormats(trimmed, examId, startOrderIndex);
    questions = parsed.questions;
    effectiveFormat = parsed.format;
  } else if (effectiveFormat === 'blackboard') {
    questions = trimmed.startsWith('<')
      ? parseXmlFormats(trimmed, examId, startOrderIndex).questions
      : parseBlackboardTab(trimmed, examId, startOrderIndex);
  } else if (effectiveFormat === 'examview') {
    questions = trimmed.startsWith('<')
      ? parseXmlFormats(trimmed, examId, startOrderIndex).questions
      : parseExamViewText(trimmed, examId, startOrderIndex);
  } else if (effectiveFormat === 'moodle_gift') {
    questions = parseMoodleGift(trimmed, examId, startOrderIndex);
  } else {
    questions = parseAiken(trimmed, examId, startOrderIndex);
  }

  if (questions.length === 0) {
    warnings.push(
      'Tidak ada butir soal yang berhasil dikenali. Periksa kembali format sumber atau pilih format manual.'
    );
  }

  return {
    detectedFormat: effectiveFormat,
    questions,
    warnings,
  };
}

export const QUIZ_GENERATOR_SAMPLES: Record<
  Exclude<QuizSourceFormat, 'auto'>,
  { filename: string; content: string }
> = {
  examview: {
    filename: 'Contoh_ExamView.txt',
    content: `1. Hasil dari $$\\int_0^2 3x^2\\,dx$$ adalah...
a. 8
b. 6
c. 4
d. 12
ANS: A

2. Indonesia adalah negara kepulauan yang dilalui garis khatulistiwa.
ANS: T

3. Lambang unsur kimia emas adalah ___ dan air memiliki rumus ___.
ANS: Au, H2O`,
  },
  blackboard: {
    filename: 'Contoh_Blackboard_Pool.txt',
    content: `MC\tBerapakah massa molar H2SO4?\t98 g/mol\tcorrect\t64 g/mol\tincorrect\t49 g/mol\tincorrect\t100 g/mol\tincorrect
TF\tArus listrik mengalir dari potensial tinggi ke potensial rendah.\tTRUE
FIB\tSatuan hambatan listrik adalah ___ dan tegangan adalah ___.\tohm\tvolt
MAT\tPasangkan besaran berikut dengan satuannya:\tTegangan\tVolt\tArus Listrik\tAmpere\tDaya\tWatt
ORD\tUrutkan fase pembelahan mitosis:\tProfase\tMetafase\tAnafase\tTelofase`,
  },
  moodle_gift: {
    filename: 'Contoh_Moodle_GIFT.gift',
    content: `::Soal 1:: Nilai dari $2^5$ adalah... {=32 ~16 ~64 ~25}

::Soal 2:: Fotosintesis terjadi di dalam organel mitokondria. {FALSE}

::Soal 3:: Pasangkan ibu kota negara berikut: {=Indonesia -> Jakarta =Jepang -> Tokyo =Prancis -> Paris}`,
  },
  moodle_xml: {
    filename: 'Contoh_Moodle_XML.xml',
    content: `<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="multichoice">
    <questiontext format="html"><text>Planet terbesar di Tata Surya adalah...</text></questiontext>
    <single>true</single>
    <answer fraction="100"><text>Jupiter</text></answer>
    <answer fraction="0"><text>Saturnus</text></answer>
    <answer fraction="0"><text>Mars</text></answer>
  </question>
  <question type="truefalse">
    <questiontext format="html"><text>Air mendidih pada suhu 100 derajat Celcius pada tekanan 1 atm.</text></questiontext>
    <answer fraction="100"><text>true</text></answer>
    <answer fraction="0"><text>false</text></answer>
  </question>
</quiz>`,
  },
  aiken: {
    filename: 'Contoh_Aiken.txt',
    content: `Manakah yang merupakan asam kuat?
A. CH3COOH
B. H2SO4
C. H2CO3
D. NH4OH
ANSWER: B

Bilangan prima terkecil adalah...
A. 1
B. 2
C. 3
D. 5
ANSWER: B`,
  },
};
