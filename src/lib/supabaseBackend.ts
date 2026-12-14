import {
  AnswerKeyEntry,
  AnswerValue,
  Exam,
  ExamAnswerKey,
  ExamPackage,
  ExamSession,
  MatchingPair,
  Narrative,
  PackageNarrative,
  PackageQuestion,
  Question,
  QuestionOption,
  QuestionType,
  Student,
  StudentSessionIdentity,
  ViolationLog,
  ViolationType,
} from '../types/database';
import { generateId, sha256Hex } from './crypto';
import { auth } from './firebase';
import {
  createSupabaseClientForCredentials,
  getActiveSupabaseClient,
  validateSupabasePublicCredentials,
} from './supabaseConfig';

export interface SupabaseConnectionTestResult {
  ok: boolean;
  tablesReady: boolean;
  schemaOutdated?: boolean;
  examCount?: number;
  message: string;
}

function isMissingColumnError(
  error: { message?: string; code?: string } | null | undefined
): boolean {
  if (!error) return false;
  const code = (error.code || '').toUpperCase();
  const msg = error.message || '';
  return (
    code === 'PGRST204' ||
    code === '42703' ||
    /Could not find the '[^']+' column/i.test(msg) ||
    /column .* does not exist/i.test(msg)
  );
}

export async function testSupabaseConnection(
  url: string,
  anonKey: string
): Promise<SupabaseConnectionTestResult> {
  const validationErr = validateSupabasePublicCredentials(url, anonKey);
  if (validationErr) {
    return { ok: false, tablesReady: false, message: validationErr };
  }

  try {
    const client = createSupabaseClientForCredentials(url, anonKey);
    const { count, error } = await client
      .from('exams')
      .select('id', { count: 'exact', head: true });

    if (!error) {
      const [examColsRes, pkgColsRes, sessionColsRes] = await Promise.all([
        client.from('exams').select('id, kkm, selected_question_ids').limit(1),
        client.from('exam_packages').select('exam_id, kkm').limit(1),
        client
          .from('exam_sessions')
          .select('id, grading_status, manual_scores, manual_notes')
          .limit(1),
      ]);
      const missingUpgrade = [examColsRes.error, pkgColsRes.error, sessionColsRes.error].some((e) =>
        isMissingColumnError(e)
      );
      if (missingUpgrade) {
        return {
          ok: true,
          tablesReady: true,
          schemaOutdated: true,
          examCount: count ?? 0,
          message: `Koneksi berhasil (${count ?? 0} ujian ditemukan), tetapi struktur tabel Supabase Anda masih versi lama (belum memiliki kolom KKM, Susun Paket Soal, & Penilaian Esai). Salin dan jalankan Skrip SQL terbaru di SQL Editor Supabase agar seluruh fitur aktif penuh.`,
        };
      }
      return {
        ok: true,
        tablesReady: true,
        schemaOutdated: false,
        examCount: count ?? 0,
        message: `Koneksi ke Supabase berhasil! Seluruh tabel CBT siap digunakan (${count ?? 0} ujian ditemukan).`,
      };
    }

    const msg = error.message || '';
    const code = error.code || '';
    if (
      code === '42P01' ||
      code === 'PGRST205' ||
      msg.includes('Could not find the table') ||
      msg.includes('does not exist')
    ) {
      return {
        ok: true,
        tablesReady: false,
        message:
          'API Supabase merespons dengan baik, namun tabel CBT belum dibuat. Salin dan jalankan Skrip SQL di Supabase SQL Editor.',
      };
    }

    if (
      code === '401' ||
      msg.toLowerCase().includes('invalid api key') ||
      msg.toLowerCase().includes('jwt')
    ) {
      return {
        ok: false,
        tablesReady: false,
        message: 'Anon / Publishable Key Supabase tidak valid atau tidak cocok dengan Project URL.',
      };
    }

    return {
      ok: false,
      tablesReady: false,
      message: `Gagal terhubung ke Supabase: ${msg}`,
    };
  } catch (err) {
    return {
      ok: false,
      tablesReady: false,
      message:
        err instanceof Error
          ? `Gagal menjangkau server Supabase: ${err.message}`
          : 'Gagal menjangkau server Supabase.',
    };
  }
}

interface DbExamRow {
  id: string;
  title: string;
  subject: string;
  grade_level: string;
  duration_minutes: number;
  kkm?: number | null;
  token_enabled: boolean;
  is_active: boolean;
  question_count: number;
  selected_question_ids?: string[] | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface DbNarrativeRow {
  id: string;
  exam_id: string;
  title: string;
  content: string;
  image_url: string;
  video_url: string;
  created_at: string;
  updated_at: string;
}

interface DbQuestionRow {
  id: string;
  exam_id: string;
  narrative_id: string;
  order_index: number;
  type: QuestionType;
  prompt: string;
  image_url: string;
  options: QuestionOption[];
  correct_option_ids: string[];
  essay_keywords: string[];
  matching_pairs: MatchingPair[];
  weight: number;
  created_at: string;
  updated_at: string;
}

interface DbStudentRow {
  nisn: string;
  name: string;
  grade_level: string;
  class_name: string;
  auth_hash: string;
  created_at: string;
  updated_at: string;
}

interface DbSessionRow {
  id: string;
  exam_id: string;
  exam_title: string;
  subject: string;
  grade_level: string;
  nisn: string;
  student_name: string;
  class_name: string;
  owner_uid: string;
  status: ExamSession['status'];
  grading_status?: ExamSession['gradingStatus'] | null;
  violation_count: number;
  answers: Record<string, AnswerValue>;
  flagged_questions: string[];
  question_order: string[];
  answered_count: number;
  total_questions: number;
  score: number;
  correct_count: number;
  manual_scores?: Record<string, number> | null;
  manual_notes?: Record<string, string> | null;
  started_at: string;
  last_active_at: string;
  finished_at: string | null;
}

interface DbViolationLogRow {
  id: string;
  session_id: string;
  exam_id: string;
  nisn: string;
  student_name: string;
  owner_uid: string;
  type: ViolationType;
  detail: string;
  strike_number: number;
  created_at: string;
}

function mapExamRow(r: DbExamRow): Exam {
  return {
    id: r.id,
    title: r.title,
    subject: r.subject,
    gradeLevel: r.grade_level,
    durationMinutes: r.duration_minutes,
    kkm: r.kkm !== undefined && r.kkm !== null ? Number(r.kkm) : 75,
    tokenEnabled: r.token_enabled,
    isActive: r.is_active,
    questionCount: r.question_count,
    selectedQuestionIds: Array.isArray(r.selected_question_ids)
      ? r.selected_question_ids
      : [],
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapNarrativeRow(r: DbNarrativeRow): Narrative {
  return {
    id: r.id,
    examId: r.exam_id,
    title: r.title,
    content: r.content,
    imageUrl: r.image_url,
    videoUrl: r.video_url || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapQuestionRow(r: DbQuestionRow): Question {
  return {
    id: r.id,
    examId: r.exam_id,
    narrativeId: r.narrative_id || '',
    orderIndex: r.order_index,
    type: r.type,
    prompt: r.prompt,
    imageUrl: r.image_url || '',
    options: Array.isArray(r.options) ? r.options : [],
    correctOptionIds: Array.isArray(r.correct_option_ids) ? r.correct_option_ids : [],
    essayKeywords: Array.isArray(r.essay_keywords) ? r.essay_keywords : [],
    matchingPairs: Array.isArray(r.matching_pairs) ? r.matching_pairs : [],
    weight: Number(r.weight) || 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapStudentRow(r: DbStudentRow): Student {
  return {
    nisn: r.nisn,
    name: r.name,
    gradeLevel: r.grade_level,
    className: r.class_name,
    authHash: r.auth_hash,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapSessionRow(r: DbSessionRow): ExamSession {
  return {
    id: r.id,
    examId: r.exam_id,
    examTitle: r.exam_title,
    subject: r.subject,
    gradeLevel: r.grade_level,
    nisn: r.nisn,
    studentName: r.student_name,
    className: r.class_name,
    ownerUid: r.owner_uid,
    status: r.status,
    gradingStatus: r.grading_status || 'pending_manual',
    violationCount: r.violation_count,
    answers: r.answers || {},
    flaggedQuestions: Array.isArray(r.flagged_questions) ? r.flagged_questions : [],
    questionOrder: Array.isArray(r.question_order) ? r.question_order : [],
    answeredCount: r.answered_count,
    totalQuestions: r.total_questions,
    score: Number(r.score) || 0,
    correctCount: r.correct_count,
    manualScores:
      r.manual_scores && typeof r.manual_scores === 'object' ? r.manual_scores : {},
    manualNotes:
      r.manual_notes && typeof r.manual_notes === 'object' ? r.manual_notes : {},
    startedAt: r.started_at,
    lastActiveAt: r.last_active_at,
    finishedAt: r.finished_at,
  };
}

function mapViolationRow(r: DbViolationLogRow): ViolationLog {
  return {
    id: r.id,
    sessionId: r.session_id,
    examId: r.exam_id,
    nisn: r.nisn,
    studentName: r.student_name,
    ownerUid: r.owner_uid,
    type: r.type,
    detail: r.detail,
    strikeNumber: r.strike_number,
    createdAt: r.created_at,
  };
}

export async function sbListActiveExams(): Promise<Exam[]> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('exams')
    .select('*')
    .eq('is_active', true)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return ((data || []) as DbExamRow[]).map(mapExamRow);
}

export async function sbListAllExams(): Promise<Exam[]> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('exams')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return ((data || []) as DbExamRow[]).map(mapExamRow);
}

export async function sbGetExamSecretToken(examId: string): Promise<string> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('exam_admin_secrets')
    .select('token')
    .eq('exam_id', examId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { token?: string } | null)?.token || '';
}

export async function sbSaveExamWithToken(
  exam: Omit<Exam, 'createdBy' | 'createdAt' | 'updatedAt'>,
  tokenPlain: string,
  previousTokenPlain?: string
): Promise<void> {
  const sb = getActiveSupabaseClient();
  const cleanToken = tokenPlain.trim().toUpperCase().slice(0, 32);
  const now = new Date().toISOString();

  let existing: unknown = null;
  const existingRes = await sb
    .from('exams')
    .select('id, created_by, selected_question_ids')
    .eq('id', exam.id)
    .maybeSingle();
  if (existingRes.error && isMissingColumnError(existingRes.error)) {
    const fallbackExisting = await sb
      .from('exams')
      .select('id, created_by')
      .eq('id', exam.id)
      .maybeSingle();
    existing = fallbackExisting.data;
  } else {
    existing = existingRes.data;
  }

  const existingTyped = existing as {
    created_by?: string;
    selected_question_ids?: string[];
  } | null;

  const createdBy =
    existingTyped?.created_by ||
    auth.currentUser?.uid ||
    auth.currentUser?.email ||
    'admin';

  const selectedQuestionIds = Array.isArray(exam.selectedQuestionIds)
    ? exam.selectedQuestionIds
    : Array.isArray(existingTyped?.selected_question_ids)
    ? existingTyped.selected_question_ids
    : [];

  const kkm = Math.max(0, Math.min(100, Number(exam.kkm ?? 75)));

  const baseExamPayload = {
    id: exam.id,
    title: exam.title.slice(0, 200),
    subject: exam.subject.slice(0, 100),
    grade_level: exam.gradeLevel.slice(0, 40),
    duration_minutes: Math.max(5, Math.min(360, exam.durationMinutes)),
    token_enabled: exam.tokenEnabled,
    is_active: exam.isActive,
    question_count: exam.questionCount,
    created_by: createdBy,
    updated_at: now,
  };

  let { error: examErr } = await sb.from('exams').upsert({
    ...baseExamPayload,
    kkm,
    selected_question_ids: selectedQuestionIds,
  });
  if (examErr && isMissingColumnError(examErr)) {
    const retry = await sb.from('exams').upsert(baseExamPayload);
    examErr = retry.error;
  }
  if (examErr) throw new Error(examErr.message);

  if (previousTokenPlain && previousTokenPlain.trim().toUpperCase() !== cleanToken) {
    const oldHash = await sha256Hex(`${exam.id}:${previousTokenPlain.trim().toUpperCase()}`);
    await sb.from('exam_tokens').delete().eq('token_hash', oldHash);
  }

  if (cleanToken) {
    const tokenHash = await sha256Hex(`${exam.id}:${cleanToken}`);
    const { error: secErr } = await sb.from('exam_admin_secrets').upsert({
      exam_id: exam.id,
      token: cleanToken,
      updated_at: now,
    });
    if (secErr) throw new Error(secErr.message);

    const { error: tokErr } = await sb.from('exam_tokens').upsert({
      token_hash: tokenHash,
      exam_id: exam.id,
      active: exam.isActive && exam.tokenEnabled,
      updated_at: now,
    });
    if (tokErr) throw new Error(tokErr.message);
  }
}

export async function sbDeleteExamCascade(examId: string): Promise<void> {
  const sb = getActiveSupabaseClient();
  const { error } = await sb.from('exams').delete().eq('id', examId);
  if (error) throw new Error(error.message);
}

export async function sbListNarrativesByExam(examId: string): Promise<Narrative[]> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('narratives')
    .select('*')
    .eq('exam_id', examId);
  if (error) throw new Error(error.message);
  return ((data || []) as DbNarrativeRow[]).map(mapNarrativeRow);
}

export async function sbSaveNarrative(
  narrative: Omit<Narrative, 'createdAt' | 'updatedAt'>,
  skipRebuild = false
): Promise<void> {
  const sb = getActiveSupabaseClient();
  const now = new Date().toISOString();
  const { error } = await sb.from('narratives').upsert({
    id: narrative.id,
    exam_id: narrative.examId,
    title: narrative.title.slice(0, 200),
    content: narrative.content.slice(0, 30000),
    image_url: narrative.imageUrl.slice(0, 250000),
    video_url: (narrative.videoUrl || '').trim().slice(0, 1000),
    updated_at: now,
  });
  if (error) throw new Error(error.message);
  if (!skipRebuild) {
    await sbRebuildExamPackage(narrative.examId);
  }
}

export async function sbSaveNarrativesBulk(
  narratives: Array<Omit<Narrative, 'createdAt' | 'updatedAt'>>,
  examId: string,
  skipRebuild = false
): Promise<void> {
  if (narratives.length > 0) {
    const sb = getActiveSupabaseClient();
    const now = new Date().toISOString();
    const { error } = await sb.from('narratives').upsert(
      narratives.map((n) => ({
        id: n.id,
        exam_id: n.examId,
        title: n.title.slice(0, 200),
        content: n.content.slice(0, 30000),
        image_url: n.imageUrl.slice(0, 250000),
        video_url: (n.videoUrl || '').trim().slice(0, 1000),
        updated_at: now,
      }))
    );
    if (error) throw new Error(error.message);
  }
  if (!skipRebuild) {
    await sbRebuildExamPackage(examId);
  }
}

export async function sbDeleteNarrative(narrativeId: string, examId: string): Promise<void> {
  const sb = getActiveSupabaseClient();
  const { error } = await sb.from('narratives').delete().eq('id', narrativeId);
  if (error) throw new Error(error.message);
  await sbRebuildExamPackage(examId);
}

export async function sbListQuestionsByExam(examId: string): Promise<Question[]> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('questions')
    .select('*')
    .eq('exam_id', examId)
    .order('order_index', { ascending: true });
  if (error) throw new Error(error.message);
  return ((data || []) as DbQuestionRow[]).map(mapQuestionRow);
}

export async function sbListAllQuestions(): Promise<Question[]> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('questions')
    .select('*')
    .order('order_index', { ascending: true });
  if (error) throw new Error(error.message);
  return ((data || []) as DbQuestionRow[]).map(mapQuestionRow);
}

export async function sbListAllNarratives(): Promise<Narrative[]> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('narratives')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return ((data || []) as DbNarrativeRow[]).map(mapNarrativeRow);
}

export async function sbFetchExamById(examId: string): Promise<Exam | null> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('exams')
    .select('*')
    .eq('id', examId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapExamRow(data as DbExamRow) : null;
}

export async function sbUpdateExamSelectedQuestions(
  examId: string,
  selectedQuestionIds: string[]
): Promise<void> {
  const sb = getActiveSupabaseClient();
  const cleaned = Array.from(new Set(selectedQuestionIds.filter(Boolean))).slice(0, 200);
  const { error } = await sb
    .from('exams')
    .update({
      selected_question_ids: cleaned,
      updated_at: new Date().toISOString(),
    })
    .eq('id', examId);
  if (error) {
    if (isMissingColumnError(error)) {
      throw new Error(
        'Kolom "selected_question_ids" belum tersedia di Supabase. Jalankan Skrip SQL terbaru di Menu Admin -> Koneksi Supabase -> SQL Editor terlebih dahulu.'
      );
    }
    throw new Error(error.message);
  }
  await sbRebuildExamPackage(examId);
}

export async function sbSaveQuestion(
  question: Omit<Question, 'createdAt' | 'updatedAt'>,
  skipRebuild = false
): Promise<void> {
  const sb = getActiveSupabaseClient();
  const now = new Date().toISOString();
  const { error } = await sb.from('questions').upsert({
    id: question.id,
    exam_id: question.examId,
    narrative_id: question.narrativeId || '',
    order_index: question.orderIndex,
    type: question.type,
    prompt: question.prompt.slice(0, 15000),
    image_url: question.imageUrl.slice(0, 250000),
    options: question.options.slice(0, 12),
    correct_option_ids: question.correctOptionIds.slice(0, 12),
    essay_keywords: question.essayKeywords.slice(0, 20),
    matching_pairs: (question.matchingPairs || []).slice(0, 12),
    weight: Math.max(1, Math.min(100, question.weight || 1)),
    updated_at: now,
  });
  if (error) throw new Error(error.message);
  if (!skipRebuild) {
    const exam = await sbFetchExamById(question.examId);
    if (
      exam?.selectedQuestionIds &&
      exam.selectedQuestionIds.length > 0 &&
      !exam.selectedQuestionIds.includes(question.id)
    ) {
      await sbUpdateExamSelectedQuestions(question.examId, [
        ...exam.selectedQuestionIds,
        question.id,
      ]);
      return;
    }
    await sbRebuildExamPackage(question.examId);
  }
}

export async function sbSaveQuestionsBulk(
  questions: Array<Omit<Question, 'createdAt' | 'updatedAt'>>,
  examId: string
): Promise<void> {
  if (questions.length > 0) {
    const sb = getActiveSupabaseClient();
    const now = new Date().toISOString();
    const { error } = await sb.from('questions').upsert(
      questions.map((q) => ({
        id: q.id,
        exam_id: q.examId,
        narrative_id: q.narrativeId || '',
        order_index: q.orderIndex,
        type: q.type,
        prompt: q.prompt.slice(0, 15000),
        image_url: q.imageUrl.slice(0, 250000),
        options: q.options.slice(0, 12),
        correct_option_ids: q.correctOptionIds.slice(0, 12),
        essay_keywords: q.essayKeywords.slice(0, 20),
        matching_pairs: (q.matchingPairs || []).slice(0, 12),
        weight: Math.max(1, Math.min(100, q.weight || 1)),
        updated_at: now,
      }))
    );
    if (error) throw new Error(error.message);

    const exam = await sbFetchExamById(examId);
    if (exam?.selectedQuestionIds && exam.selectedQuestionIds.length > 0) {
      const merged = Array.from(
        new Set([...exam.selectedQuestionIds, ...questions.map((q) => q.id)])
      );
      await sbUpdateExamSelectedQuestions(examId, merged);
      return;
    }
  }
  await sbRebuildExamPackage(examId);
}

export async function sbDeleteQuestion(questionId: string, examId: string): Promise<void> {
  const sb = getActiveSupabaseClient();
  const { error } = await sb.from('questions').delete().eq('id', questionId);
  if (error) throw new Error(error.message);
  const exam = await sbFetchExamById(examId);
  if (exam?.selectedQuestionIds && exam.selectedQuestionIds.includes(questionId)) {
    const remaining = exam.selectedQuestionIds.filter((id) => id !== questionId);
    await sbUpdateExamSelectedQuestions(examId, remaining);
    return;
  }
  await sbRebuildExamPackage(examId);
}

export async function sbRebuildExamPackage(examId: string): Promise<void> {
  const sb = getActiveSupabaseClient();
  const { data: examRow, error: examErr } = await sb
    .from('exams')
    .select('*')
    .eq('id', examId)
    .maybeSingle();
  if (examErr) throw new Error(examErr.message);
  if (!examRow) return;
  const exam = mapExamRow(examRow as DbExamRow);

  const selectedIds = exam.selectedQuestionIds || [];
  let questions: Question[] = [];
  let narratives: Narrative[] = [];

  if (selectedIds.length > 0) {
    const [allQuestions, allNarratives] = await Promise.all([
      sbListAllQuestions(),
      sbListAllNarratives(),
    ]);
    const qMap = new Map(allQuestions.map((q) => [q.id, q]));
    questions = selectedIds
      .map((id, idx) => {
        const q = qMap.get(id);
        return q ? { ...q, orderIndex: idx + 1 } : null;
      })
      .filter((q): q is Question => Boolean(q));

    const neededNarIds = new Set(questions.map((q) => q.narrativeId).filter(Boolean));
    narratives = allNarratives.filter(
      (n) => n.examId === examId || neededNarIds.has(n.id)
    );
  } else {
    const [examNarratives, examQuestions] = await Promise.all([
      sbListNarrativesByExam(examId),
      sbListQuestionsByExam(examId),
    ]);
    narratives = examNarratives;
    questions = examQuestions;
  }

  const pkgNarratives: PackageNarrative[] = narratives.slice(0, 50).map((n) => ({
    id: n.id,
    title: n.title,
    content: n.content,
    imageUrl: n.imageUrl,
    videoUrl: n.videoUrl || '',
  }));

  const pkgQuestions: PackageQuestion[] = questions.slice(0, 150).map((q) => {
    if (q.type === 'matching' && q.matchingPairs?.length) {
      return {
        id: q.id,
        narrativeId: q.narrativeId || '',
        orderIndex: q.orderIndex,
        type: q.type,
        prompt: q.prompt,
        imageUrl: q.imageUrl,
        options: q.matchingPairs.map((p) => ({ id: p.id, text: p.right })),
        matchingPairs: q.matchingPairs.map((p) => ({ id: p.id, left: p.left, right: '' })),
        weight: q.weight,
      };
    }
    return {
      id: q.id,
      narrativeId: q.narrativeId || '',
      orderIndex: q.orderIndex,
      type: q.type,
      prompt: q.prompt,
      imageUrl: q.imageUrl,
      options: q.options,
      weight: q.weight,
    };
  });

  const keys: Record<string, AnswerKeyEntry> = {};
  for (const q of questions) {
    keys[q.id] = {
      type: q.type,
      correctOptionIds: q.correctOptionIds,
      essayKeywords: q.essayKeywords,
      matchingPairs: q.matchingPairs || [],
      weight: q.weight,
    };
  }

  const now = new Date().toISOString();

  const basePackagePayload = {
    exam_id: examId,
    title: exam.title,
    subject: exam.subject,
    grade_level: exam.gradeLevel,
    duration_minutes: exam.durationMinutes,
    narratives: pkgNarratives,
    questions: pkgQuestions,
    updated_at: now,
  };

  const [pkgRes, { error: keyErr }, { error: countErr }] = await Promise.all([
    sb.from('exam_packages').upsert({
      ...basePackagePayload,
      kkm: exam.kkm ?? 75,
    }),
    sb.from('exam_answer_keys').upsert({
      exam_id: examId,
      keys,
      updated_at: now,
    }),
    sb
      .from('exams')
      .update({ question_count: questions.length, updated_at: now })
      .eq('id', examId),
  ]);

  let pkgErr = pkgRes.error;
  if (pkgErr && isMissingColumnError(pkgErr)) {
    const retryPkg = await sb.from('exam_packages').upsert(basePackagePayload);
    pkgErr = retryPkg.error;
  }

  if (pkgErr) throw new Error(pkgErr.message);
  if (keyErr) throw new Error(keyErr.message);
  if (countErr) throw new Error(countErr.message);
}

export async function sbListStudents(): Promise<Student[]> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('students')
    .select('*')
    .order('name', { ascending: true });
  if (error) throw new Error(error.message);
  return ((data || []) as DbStudentRow[]).map(mapStudentRow);
}

export async function sbSaveStudentWithPassword(input: {
  nisn: string;
  name: string;
  gradeLevel: string;
  className: string;
  password: string;
}): Promise<void> {
  const sb = getActiveSupabaseClient();
  const nisn = input.nisn.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  if (!nisn) throw new Error('NISN hanya boleh berisi huruf, angka, _ atau -.');
  const cleanName = input.name.trim().slice(0, 120);
  const cleanGrade = (input.gradeLevel.trim() || 'Umum').slice(0, 40);
  const cleanClass = (input.className.trim() || 'Umum').slice(0, 40);
  const cleanPassword = input.password.trim() || 'siswa123';
  const authHash = await sha256Hex(`${nisn}:${cleanPassword}`);
  const now = new Date().toISOString();

  const { data: prev } = await sb
    .from('students')
    .select('auth_hash')
    .eq('nisn', nisn)
    .maybeSingle();

  const prevHash = (prev as { auth_hash?: string } | null)?.auth_hash;
  if (prevHash && prevHash !== authHash) {
    await sb.from('student_auth').delete().eq('auth_hash', prevHash);
  }

  const { error: stuErr } = await sb.from('students').upsert({
    nisn,
    name: cleanName,
    grade_level: cleanGrade,
    class_name: cleanClass,
    auth_hash: authHash,
    updated_at: now,
  });
  if (stuErr) throw new Error(stuErr.message);

  const { error: authErr } = await sb.from('student_auth').upsert({
    auth_hash: authHash,
    nisn,
    name: cleanName,
    grade_level: cleanGrade,
    class_name: cleanClass,
    updated_at: now,
  });
  if (authErr) throw new Error(authErr.message);
}

export async function sbSaveStudentsBulk(
  inputs: Array<{
    nisn: string;
    name: string;
    gradeLevel: string;
    className: string;
    password: string;
  }>,
  onProgress?: (processed: number, total: number) => void
): Promise<{ importedCount: number }> {
  const sb = getActiveSupabaseClient();
  const deduped = new Map<
    string,
    { nisn: string; name: string; gradeLevel: string; className: string; password: string }
  >();

  for (const row of inputs) {
    const nisn = row.nisn.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    const name = row.name.trim().slice(0, 120);
    if (!nisn || !name) continue;
    deduped.set(nisn, {
      nisn,
      name,
      gradeLevel: (row.gradeLevel.trim() || 'Umum').slice(0, 40),
      className: (row.className.trim() || 'Umum').slice(0, 40),
      password: row.password.trim() || 'siswa123',
    });
  }

  const normalized = Array.from(deduped.values());
  if (normalized.length === 0) {
    throw new Error('Tidak ada data peserta valid untuk disimpan.');
  }

  const now = new Date().toISOString();
  const CHUNK_SIZE = 150;
  let processed = 0;

  for (let i = 0; i < normalized.length; i += CHUNK_SIZE) {
    const chunk = normalized.slice(i, i + CHUNK_SIZE);
    const hashes = await Promise.all(
      chunk.map((item) => sha256Hex(`${item.nisn}:${item.password}`))
    );

    const studentRows = chunk.map((item, idx) => ({
      nisn: item.nisn,
      name: item.name,
      grade_level: item.gradeLevel,
      class_name: item.className,
      auth_hash: hashes[idx],
      updated_at: now,
    }));

    const authRows = chunk.map((item, idx) => ({
      auth_hash: hashes[idx],
      nisn: item.nisn,
      name: item.name,
      grade_level: item.gradeLevel,
      class_name: item.className,
      updated_at: now,
    }));

    const { error: stuErr } = await sb.from('students').upsert(studentRows);
    if (stuErr) throw new Error(stuErr.message);

    const { error: authErr } = await sb.from('student_auth').upsert(authRows);
    if (authErr) throw new Error(authErr.message);

    processed += chunk.length;
    onProgress?.(processed, normalized.length);
  }

  return { importedCount: normalized.length };
}

export async function sbDeleteStudent(nisn: string): Promise<void> {
  const sb = getActiveSupabaseClient();
  const { error } = await sb.from('students').delete().eq('nisn', nisn);
  if (error) throw new Error(error.message);
}

export async function sbAuthenticateStudentAndVerifyToken(params: {
  nisn: string;
  password: string;
  examId: string;
  token: string;
  tokenEnabled: boolean;
}): Promise<StudentSessionIdentity> {
  const sb = getActiveSupabaseClient();
  const cleanNisn = params.nisn.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanNisn || !params.password) {
    throw new Error('Username/NISN dan Password wajib diisi.');
  }

  const authHash = await sha256Hex(`${cleanNisn}:${params.password.trim()}`);
  const { data: studentRow, error: stuErr } = await sb
    .from('student_auth')
    .select('nisn, name, grade_level, class_name')
    .eq('auth_hash', authHash)
    .maybeSingle();

  if (stuErr) throw new Error(stuErr.message);
  if (!studentRow) {
    throw new Error('NISN atau Password tidak sesuai. Periksa kembali data peserta Anda.');
  }

  if (params.tokenEnabled) {
    const cleanToken = params.token.trim().toUpperCase();
    if (!cleanToken) {
      throw new Error('Token Ujian wajib dimasukkan untuk mata pelajaran ini.');
    }
    const tokenHash = await sha256Hex(`${params.examId}:${cleanToken}`);
    const { data: tokRow, error: tokErr } = await sb
      .from('exam_tokens')
      .select('active')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (tokErr) throw new Error(tokErr.message);
    if (!tokRow || (tokRow as { active?: boolean }).active !== true) {
      throw new Error('Token Ujian tidak valid atau belum diaktifkan oleh Proktor.');
    }
  }

  const raw = studentRow as {
    nisn: string;
    name: string;
    grade_level: string;
    class_name: string;
  };
  return {
    nisn: raw.nisn,
    name: raw.name,
    gradeLevel: raw.grade_level,
    className: raw.class_name,
  };
}

export async function sbAuthenticateStudentCredentialsOnly(params: {
  nisn: string;
  password: string;
}): Promise<StudentSessionIdentity> {
  const sb = getActiveSupabaseClient();
  const cleanNisn = params.nisn.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanNisn || !params.password) {
    throw new Error('Username/NISN dan Password wajib diisi.');
  }

  const authHash = await sha256Hex(`${cleanNisn}:${params.password.trim()}`);
  const { data: studentRow, error: stuErr } = await sb
    .from('student_auth')
    .select('nisn, name, grade_level, class_name')
    .eq('auth_hash', authHash)
    .maybeSingle();

  if (stuErr) throw new Error(stuErr.message);
  if (!studentRow) {
    throw new Error('NISN atau Password tidak sesuai. Periksa kembali data peserta Anda.');
  }

  const raw = studentRow as {
    nisn: string;
    name: string;
    grade_level: string;
    class_name: string;
  };
  return {
    nisn: raw.nisn,
    name: raw.name,
    gradeLevel: raw.grade_level,
    className: raw.class_name,
  };
}

export async function sbFetchStudentSessionById(
  sessionId: string
): Promise<ExamSession | null> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('exam_sessions')
    .select('*')
    .eq('id', sessionId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapSessionRow(data as DbSessionRow) : null;
}

export async function sbFetchExamPackageSingleQuery(examId: string): Promise<ExamPackage> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('exam_packages')
    .select('*')
    .eq('exam_id', examId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) {
    throw new Error('Paket soal belum tersedia untuk ujian ini. Hubungi Proktor.');
  }
  const row = data as {
    exam_id: string;
    title: string;
    subject: string;
    grade_level: string;
    duration_minutes: number;
    kkm?: number | null;
    narratives: PackageNarrative[];
    questions: PackageQuestion[];
    updated_at: string;
  };
  return {
    examId: row.exam_id,
    title: row.title,
    subject: row.subject,
    gradeLevel: row.grade_level,
    durationMinutes: row.duration_minutes,
    kkm: row.kkm !== undefined && row.kkm !== null ? Number(row.kkm) : 75,
    narratives: Array.isArray(row.narratives) ? row.narratives : [],
    questions: Array.isArray(row.questions) ? row.questions : [],
    updatedAt: row.updated_at,
  };
}

export async function sbGetOrCreateExamSession(params: {
  exam: Exam;
  student: StudentSessionIdentity;
  questionOrder: string[];
  totalQuestions: number;
}): Promise<ExamSession> {
  const sb = getActiveSupabaseClient();
  const sessionId = `${params.exam.id}__${params.student.nisn}`;

  const { data: existing, error: fetchErr } = await sb
    .from('exam_sessions')
    .select('*')
    .eq('id', sessionId)
    .maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message);

  if (existing) {
    const mapped = mapSessionRow(existing as DbSessionRow);
    if (mapped.status === 'locked_violation') {
      throw new Error(
        'Akun Anda berstatus TERKUNCI PELANGGARAN (3/3). Hubungi Proktor untuk membuka kunci ujian.'
      );
    }
    if (mapped.status === 'finished') {
      throw new Error(
        mapped.gradingStatus === 'graded'
          ? 'Anda sudah menyelesaikan ujian ini dan nilai telah dirilis. Buka menu "Lihat Hasil & Cetak PDF" untuk melihat nilai dan belajar kembali.'
          : 'Anda sudah menyelesaikan ujian ini. Jawaban sedang dalam proses penilaian oleh guru.'
      );
    }
    return mapped;
  }

  const now = new Date().toISOString();
  const newRow: DbSessionRow = {
    id: sessionId,
    exam_id: params.exam.id,
    exam_title: params.exam.title,
    subject: params.exam.subject,
    grade_level: params.exam.gradeLevel,
    nisn: params.student.nisn,
    student_name: params.student.name,
    class_name: params.student.className,
    owner_uid: auth.currentUser?.uid || params.student.nisn,
    status: 'in_progress',
    grading_status: 'pending_manual',
    violation_count: 0,
    answers: {},
    flagged_questions: [],
    question_order: params.questionOrder.slice(0, 200),
    answered_count: 0,
    total_questions: params.totalQuestions,
    score: 0,
    correct_count: 0,
    manual_scores: {},
    manual_notes: {},
    started_at: now,
    last_active_at: now,
    finished_at: null,
  };

  let { error: insErr } = await sb.from('exam_sessions').insert(newRow);
  if (insErr && isMissingColumnError(insErr)) {
    const {
      grading_status: _gs,
      manual_scores: _ms,
      manual_notes: _mn,
      ...legacyRow
    } = newRow;
    const retryInsert = await sb.from('exam_sessions').insert(legacyRow);
    insErr = retryInsert.error;
  }
  if (insErr) throw new Error(insErr.message);

  return mapSessionRow(newRow);
}

export async function sbSyncExamAnswers(
  sessionId: string,
  answers: Record<string, AnswerValue>,
  flaggedQuestions: string[],
  answeredCount: number
): Promise<void> {
  const sb = getActiveSupabaseClient();
  const { error } = await sb
    .from('exam_sessions')
    .update({
      answers,
      flagged_questions: flaggedQuestions.slice(0, 200),
      answered_count: answeredCount,
      last_active_at: new Date().toISOString(),
    })
    .eq('id', sessionId);
  if (error) throw new Error(error.message);
}

export async function sbRecordViolationStrike(params: {
  sessionId: string;
  examId: string;
  nisn: string;
  studentName: string;
  type: ViolationType;
  detail: string;
  nextStrikeNumber: number;
}): Promise<void> {
  const sb = getActiveSupabaseClient();
  const clampedStrike = Math.max(1, Math.min(3, params.nextStrikeNumber));
  const nextStatus = clampedStrike >= 3 ? 'locked_violation' : 'violation_warning';
  const now = new Date().toISOString();

  await Promise.all([
    sb
      .from('exam_sessions')
      .update({
        status: nextStatus,
        violation_count: clampedStrike,
        last_active_at: now,
      })
      .eq('id', params.sessionId),
    sb.from('violation_logs').insert({
      id: generateId('vlog'),
      session_id: params.sessionId,
      exam_id: params.examId,
      nisn: params.nisn,
      student_name: params.studentName.slice(0, 120),
      owner_uid: auth.currentUser?.uid || params.nisn,
      type: params.type,
      detail: params.detail.slice(0, 300),
      strike_number: clampedStrike,
      created_at: now,
    }),
  ]);
}

export async function sbFetchAnswerKey(examId: string): Promise<ExamAnswerKey> {
  const sb = getActiveSupabaseClient();
  const { data, error } = await sb
    .from('exam_answer_keys')
    .select('*')
    .eq('exam_id', examId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    throw new Error('Kunci jawaban ujian tidak ditemukan.');
  }
  const row = data as { exam_id: string; keys: Record<string, AnswerKeyEntry>; updated_at: string };
  return {
    examId: row.exam_id,
    keys: row.keys || {},
    updatedAt: row.updated_at,
  };
}

export async function sbFinishSessionUpdate(params: {
  sessionId: string;
  answers: Record<string, AnswerValue>;
  flaggedQuestions: string[];
  answeredCount: number;
  score: number;
  correctCount: number;
  gradingStatus?: ExamSession['gradingStatus'];
}): Promise<void> {
  const sb = getActiveSupabaseClient();
  const now = new Date().toISOString();
  const baseFinishUpdate = {
    answers: params.answers,
    flagged_questions: params.flaggedQuestions.slice(0, 200),
    answered_count: params.answeredCount,
    status: 'finished' as const,
    score: params.score,
    correct_count: params.correctCount,
    last_active_at: now,
    finished_at: now,
  };
  let { error } = await sb
    .from('exam_sessions')
    .update({
      ...baseFinishUpdate,
      grading_status: params.gradingStatus || 'pending_manual',
    })
    .eq('id', params.sessionId);
  if (error && isMissingColumnError(error)) {
    const retryFinish = await sb
      .from('exam_sessions')
      .update(baseFinishUpdate)
      .eq('id', params.sessionId);
    error = retryFinish.error;
  }
  if (error) throw new Error(error.message);
}

export async function sbSaveManualEssayGrades(params: {
  sessionId: string;
  manualScores: Record<string, number>;
  manualNotes: Record<string, string>;
  score: number;
  correctCount: number;
  gradingStatus: 'pending_manual' | 'graded';
}): Promise<void> {
  const sb = getActiveSupabaseClient();
  const { error } = await sb
    .from('exam_sessions')
    .update({
      manual_scores: params.manualScores,
      manual_notes: params.manualNotes,
      score: params.score,
      correct_count: params.correctCount,
      grading_status: params.gradingStatus,
      last_active_at: new Date().toISOString(),
    })
    .eq('id', params.sessionId);
  if (error) {
    if (isMissingColumnError(error)) {
      throw new Error(
        'Kolom penilaian esai manual (grading_status / manual_scores / manual_notes) belum ada di database Supabase Anda. Buka Menu Admin -> Koneksi Supabase, salin Skrip SQL terbaru, lalu jalankan di Supabase SQL Editor.'
      );
    }
    throw new Error(error.message);
  }
}

export function sbSubscribeLiveSessions(
  onData: (sessions: ExamSession[]) => void
): () => void {
  const sb = getActiveSupabaseClient();
  const fetchNow = async () => {
    const { data, error } = await sb.from('exam_sessions').select('*');
    if (!error && data) {
      onData((data as DbSessionRow[]).map(mapSessionRow));
    }
  };
  void fetchNow();

  const channel = sb
    .channel(`live_sessions_${Date.now()}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'exam_sessions' },
      () => {
        void fetchNow();
      }
    )
    .subscribe();

  const pollTimer = window.setInterval(() => {
    void fetchNow();
  }, 15000);

  return () => {
    window.clearInterval(pollTimer);
    void sb.removeChannel(channel);
  };
}

export function sbSubscribeViolationLogs(
  onData: (logs: ViolationLog[]) => void
): () => void {
  const sb = getActiveSupabaseClient();
  const fetchNow = async () => {
    const { data, error } = await sb
      .from('violation_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (!error && data) {
      onData((data as DbViolationLogRow[]).map(mapViolationRow));
    }
  };
  void fetchNow();

  const channel = sb
    .channel(`violation_logs_${Date.now()}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'violation_logs' },
      () => {
        void fetchNow();
      }
    )
    .subscribe();

  const pollTimer = window.setInterval(() => {
    void fetchNow();
  }, 15000);

  return () => {
    window.clearInterval(pollTimer);
    void sb.removeChannel(channel);
  };
}

export function sbSubscribeMySessionStatus(
  sessionId: string,
  onData: (session: ExamSession | null) => void
): () => void {
  const sb = getActiveSupabaseClient();
  const fetchNow = async () => {
    const { data, error } = await sb
      .from('exam_sessions')
      .select('*')
      .eq('id', sessionId)
      .maybeSingle();
    if (!error) {
      onData(data ? mapSessionRow(data as DbSessionRow) : null);
    }
  };
  void fetchNow();

  const channel = sb
    .channel(`my_session_${sessionId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'exam_sessions',
        filter: `id=eq.${sessionId}`,
      },
      () => {
        void fetchNow();
      }
    )
    .subscribe();

  const pollTimer = window.setInterval(() => {
    void fetchNow();
  }, 10000);

  return () => {
    window.clearInterval(pollTimer);
    void sb.removeChannel(channel);
  };
}

export async function sbAdminResetStudentLogin(sessionId: string): Promise<void> {
  const sb = getActiveSupabaseClient();
  const { error } = await sb.from('exam_sessions').delete().eq('id', sessionId);
  if (error) throw new Error(error.message);
}

export async function sbAdminUnlockViolation(sessionId: string): Promise<void> {
  const sb = getActiveSupabaseClient();
  const { error } = await sb
    .from('exam_sessions')
    .update({
      status: 'in_progress',
      violation_count: 0,
      last_active_at: new Date().toISOString(),
    })
    .eq('id', sessionId);
  if (error) throw new Error(error.message);
}
