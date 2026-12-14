import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  AnswerKeyEntry,
  AnswerValue,
  Exam,
  ExamAnswerKey,
  ExamPackage,
  ExamSession,
  ItemAnalysisRow,
  Narrative,
  PackageNarrative,
  PackageQuestion,
  Question,
  Student,
  StudentSessionIdentity,
  ViolationLog,
  ViolationType,
} from '../types/database';
import { generateId, sha256Hex } from './crypto';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  sbAdminResetStudentLogin,
  sbAdminUnlockViolation,
  sbAuthenticateStudentAndVerifyToken,
  sbAuthenticateStudentCredentialsOnly,
  sbDeleteExamCascade,
  sbDeleteNarrative,
  sbDeleteQuestion,
  sbDeleteStudent,
  sbFetchAnswerKey,
  sbFetchExamById,
  sbFetchExamPackageSingleQuery,
  sbFetchStudentSessionById,
  sbFinishSessionUpdate,
  sbGetExamSecretToken,
  sbGetOrCreateExamSession,
  sbListActiveExams,
  sbListAllExams,
  sbListAllNarratives,
  sbListAllQuestions,
  sbListNarrativesByExam,
  sbListQuestionsByExam,
  sbListStudents,
  sbRebuildExamPackage,
  sbRecordViolationStrike,
  sbSaveExamWithToken,
  sbSaveManualEssayGrades,
  sbSaveNarrative,
  sbSaveNarrativesBulk,
  sbSaveQuestion,
  sbSaveQuestionsBulk,
  sbSaveStudentsBulk,
  sbSaveStudentWithPassword,
  sbSubscribeLiveSessions,
  sbSubscribeMySessionStatus,
  sbSubscribeViolationLogs,
  sbSyncExamAnswers,
  sbUpdateExamSelectedQuestions,
} from './supabaseBackend';
import {
  getActiveSupabaseClient,
  isSupabaseActive,
} from './supabaseConfig';

export function isAnswerProvided(val: AnswerValue | undefined): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.some((v) => String(v).trim().length > 0);
  return Object.values(val).some((v) => String(v).trim().length > 0);
}

export function gradeQuestionAnswer(
  key: AnswerKeyEntry,
  ans: AnswerValue | undefined
): { earnedRatio: number; isFullyCorrect: boolean } {
  if (!isAnswerProvided(ans) || ans === undefined) {
    return { earnedRatio: 0, isFullyCorrect: false };
  }

  if (key.type === 'pg' || key.type === 'true_false') {
    const selected = typeof ans === 'string' ? ans : Array.isArray(ans) ? ans[0] : '';
    const ok = Boolean(selected && key.correctOptionIds.includes(selected));
    return { earnedRatio: ok ? 1 : 0, isFullyCorrect: ok };
  }

  if (key.type === 'pg_kompleks') {
    const selectedArr = Array.isArray(ans)
      ? [...ans].sort()
      : typeof ans === 'string'
      ? [ans]
      : [];
    const expectedArr = [...key.correctOptionIds].sort();
    const ok =
      selectedArr.length === expectedArr.length &&
      selectedArr.every((v, idx) => v === expectedArr[idx]);
    return { earnedRatio: ok ? 1 : 0, isFullyCorrect: ok };
  }

  if (key.type === 'fill_in_blank') {
    const blanks = Array.isArray(ans)
      ? ans
      : typeof ans === 'string'
      ? [ans]
      : [];
    const expectedList = key.essayKeywords || [];
    if (expectedList.length === 0) return { earnedRatio: 0, isFullyCorrect: false };
    let matchedCount = 0;
    expectedList.forEach((expectedRaw, idx) => {
      const studentVal = (blanks[idx] ?? '').trim().toLowerCase();
      if (!studentVal) return;
      const acceptedVariants = expectedRaw
        .split('|')
        .map((v) => v.trim().toLowerCase())
        .filter(Boolean);
      if (acceptedVariants.includes(studentVal)) {
        matchedCount += 1;
      }
    });
    const ratio = matchedCount / expectedList.length;
    return { earnedRatio: ratio, isFullyCorrect: matchedCount === expectedList.length };
  }

  if (key.type === 'matching') {
    const pairs = key.matchingPairs || [];
    if (pairs.length === 0 || typeof ans !== 'object' || Array.isArray(ans)) {
      return { earnedRatio: 0, isFullyCorrect: false };
    }
    let matchedCount = 0;
    for (const p of pairs) {
      if (ans[p.id] === p.id) {
        matchedCount += 1;
      }
    }
    const ratio = matchedCount / pairs.length;
    return { earnedRatio: ratio, isFullyCorrect: matchedCount === pairs.length };
  }

  if (key.type === 'ordering') {
    const selectedArr = Array.isArray(ans) ? ans : [];
    const expectedArr = key.correctOptionIds || [];
    if (expectedArr.length === 0) return { earnedRatio: 0, isFullyCorrect: false };
    let exactPositions = 0;
    expectedArr.forEach((expectedId, idx) => {
      if (selectedArr[idx] === expectedId) exactPositions += 1;
    });
    const ok =
      selectedArr.length === expectedArr.length &&
      exactPositions === expectedArr.length;
    return { earnedRatio: ok ? 1 : 0, isFullyCorrect: ok };
  }

  if (key.type === 'esai') {
    const text = (
      typeof ans === 'string' ? ans : Array.isArray(ans) ? ans.join(' ') : ''
    )
      .trim()
      .toLowerCase();
    if (text && key.essayKeywords.length > 0) {
      const matched = key.essayKeywords.some((kw) =>
        text.includes(kw.trim().toLowerCase())
      );
      return { earnedRatio: matched ? 1 : 0, isFullyCorrect: matched };
    }
  }

  // esai_uraian always awaits manual teacher score
  return { earnedRatio: 0, isFullyCorrect: false };
}

export function computeExamResultScore(params: {
  keys: Record<string, AnswerKeyEntry>;
  answers: Record<string, AnswerValue>;
  manualScores?: Record<string, number>;
}): {
  score: number;
  correctCount: number;
  totalQuestions: number;
  earnedWeight: number;
  totalWeight: number;
} {
  const entries = Object.entries(params.keys);
  let totalWeight = 0;
  let earnedWeight = 0;
  let correctCount = 0;

  for (const [qId, key] of entries) {
    const weight = Number(key.weight) || 1;
    totalWeight += weight;

    const manualVal = params.manualScores?.[qId];
    if (key.type === 'esai_uraian' || typeof manualVal === 'number') {
      if (typeof manualVal === 'number' && !Number.isNaN(manualVal)) {
        const clamped = Math.max(0, Math.min(weight, manualVal));
        earnedWeight += clamped;
        if (clamped >= weight * 0.6) {
          correctCount += 1;
        }
      }
      continue;
    }

    const result = gradeQuestionAnswer(key, params.answers[qId]);
    earnedWeight += weight * result.earnedRatio;
    if (result.isFullyCorrect) correctCount += 1;
  }

  const score = totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 100) : 0;
  return {
    score,
    correctCount,
    totalQuestions: entries.length,
    earnedWeight,
    totalWeight,
  };
}

export async function checkIsAdminUser(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  if (user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function listActiveExams(): Promise<Exam[]> {
  if (isSupabaseActive()) return sbListActiveExams();
  try {
    const q = query(collection(db, 'exams'), where('isActive', '==', true));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Exam);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'exams');
  }
}

export async function listAllExams(): Promise<Exam[]> {
  if (isSupabaseActive()) return sbListAllExams();
  try {
    const snap = await getDocs(collection(db, 'exams'));
    return snap.docs.map((d) => d.data() as Exam);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'exams');
  }
}

export async function getExamSecretToken(examId: string): Promise<string> {
  if (isSupabaseActive()) return sbGetExamSecretToken(examId);
  const path = `exam_admin_secrets/${examId}`;
  try {
    const snap = await getDoc(doc(db, 'exam_admin_secrets', examId));
    return snap.exists() ? (snap.data().token as string) : '';
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveExamWithToken(
  examInput: Omit<Exam, 'createdAt' | 'updatedAt' | 'createdBy'>,
  tokenPlain: string,
  previousTokenPlain?: string
): Promise<void> {
  if (isSupabaseActive()) {
    return sbSaveExamWithToken(examInput, tokenPlain, previousTokenPlain);
  }
  const user = auth.currentUser;
  if (!user) throw new Error('Autentikasi admin diperlukan.');
  const normalizedToken = tokenPlain.trim().toUpperCase().slice(0, 32);
  if (normalizedToken.length < 4) {
    throw new Error('Token ujian minimal 4 karakter.');
  }

  const examRef = doc(db, 'exams', examInput.id);
  try {
    const existingSnap = await getDoc(examRef);
    const batch = writeBatch(db);
    const kkm = Math.max(0, Math.min(100, Number(examInput.kkm ?? 75)));

    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as Exam;
      batch.update(examRef, {
        title: examInput.title.slice(0, 200),
        subject: examInput.subject.slice(0, 100),
        gradeLevel: examInput.gradeLevel.slice(0, 40),
        durationMinutes: Math.max(5, Math.min(360, examInput.durationMinutes)),
        kkm,
        tokenEnabled: examInput.tokenEnabled,
        isActive: examInput.isActive,
        questionCount: examInput.questionCount,
        selectedQuestionIds: Array.isArray(examInput.selectedQuestionIds)
          ? examInput.selectedQuestionIds
          : existingData.selectedQuestionIds || [],
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(examRef, {
        id: examInput.id,
        title: examInput.title.slice(0, 200),
        subject: examInput.subject.slice(0, 100),
        gradeLevel: examInput.gradeLevel.slice(0, 40),
        durationMinutes: Math.max(5, Math.min(360, examInput.durationMinutes)),
        kkm,
        tokenEnabled: examInput.tokenEnabled,
        isActive: examInput.isActive,
        questionCount: examInput.questionCount,
        selectedQuestionIds: Array.isArray(examInput.selectedQuestionIds)
          ? examInput.selectedQuestionIds
          : [],
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'exam_admin_secrets', examInput.id), {
      examId: examInput.id,
      token: normalizedToken,
      updatedAt: serverTimestamp(),
    });

    if (previousTokenPlain && previousTokenPlain.trim().toUpperCase() !== normalizedToken) {
      const oldHash = await sha256Hex(`${examInput.id}:${previousTokenPlain.trim().toUpperCase()}`);
      batch.delete(doc(db, 'exam_tokens', oldHash));
    }

    const newHash = await sha256Hex(`${examInput.id}:${normalizedToken}`);
    batch.set(doc(db, 'exam_tokens', newHash), {
      examId: examInput.id,
      active: examInput.tokenEnabled,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `exams/${examInput.id}`);
  }
}

export async function deleteExamCascade(examId: string): Promise<void> {
  if (isSupabaseActive()) return sbDeleteExamCascade(examId);
  try {
    const oldToken = await getExamSecretToken(examId);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'exams', examId));
    batch.delete(doc(db, 'exam_admin_secrets', examId));
    batch.delete(doc(db, 'exam_packages', examId));
    batch.delete(doc(db, 'exam_answer_keys', examId));
    if (oldToken) {
      const hash = await sha256Hex(`${examId}:${oldToken.toUpperCase()}`);
      batch.delete(doc(db, 'exam_tokens', hash));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `exams/${examId}`);
  }
}

export async function listNarrativesByExam(examId: string): Promise<Narrative[]> {
  if (isSupabaseActive()) return sbListNarrativesByExam(examId);
  try {
    const q = query(collection(db, 'narratives'), where('examId', '==', examId));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Narrative);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'narratives');
  }
}

export async function saveNarrative(
  narrative: Omit<Narrative, 'createdAt' | 'updatedAt'>,
  skipRebuild = false
): Promise<void> {
  if (isSupabaseActive()) return sbSaveNarrative(narrative, skipRebuild);
  const ref = doc(db, 'narratives', narrative.id);
  try {
    const snap = await getDoc(ref);
    const cleanVideoUrl = (narrative.videoUrl || '').trim().slice(0, 1000);
    if (snap.exists()) {
      await updateDoc(ref, {
        examId: narrative.examId,
        title: narrative.title.slice(0, 200),
        content: narrative.content.slice(0, 30000),
        imageUrl: narrative.imageUrl.slice(0, 250000),
        videoUrl: cleanVideoUrl,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: narrative.id,
        examId: narrative.examId,
        title: narrative.title.slice(0, 200),
        content: narrative.content.slice(0, 30000),
        imageUrl: narrative.imageUrl.slice(0, 250000),
        videoUrl: cleanVideoUrl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    if (!skipRebuild) {
      await rebuildExamPackage(narrative.examId);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `narratives/${narrative.id}`);
  }
}

export async function saveNarrativesBulk(
  narratives: Array<Omit<Narrative, 'createdAt' | 'updatedAt'>>,
  examId: string,
  skipRebuild = false
): Promise<void> {
  if (isSupabaseActive()) return sbSaveNarrativesBulk(narratives, examId, skipRebuild);
  for (const n of narratives) {
    await saveNarrative(n, true);
  }
  if (!skipRebuild) {
    await rebuildExamPackage(examId);
  }
}

export async function deleteNarrative(narrativeId: string, examId: string): Promise<void> {
  if (isSupabaseActive()) return sbDeleteNarrative(narrativeId, examId);
  try {
    await deleteDoc(doc(db, 'narratives', narrativeId));
    await rebuildExamPackage(examId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `narratives/${narrativeId}`);
  }
}

export async function listQuestionsByExam(examId: string): Promise<Question[]> {
  if (isSupabaseActive()) return sbListQuestionsByExam(examId);
  try {
    const q = query(collection(db, 'questions'), where('examId', '==', examId));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as Question)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'questions');
  }
}

export async function listAllQuestions(): Promise<Question[]> {
  if (isSupabaseActive()) return sbListAllQuestions();
  try {
    const snap = await getDocs(collection(db, 'questions'));
    return snap.docs
      .map((d) => d.data() as Question)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'questions');
  }
}

export async function listAllNarratives(): Promise<Narrative[]> {
  if (isSupabaseActive()) return sbListAllNarratives();
  try {
    const snap = await getDocs(collection(db, 'narratives'));
    return snap.docs.map((d) => d.data() as Narrative);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'narratives');
  }
}

export async function updateExamSelectedQuestions(
  examId: string,
  selectedQuestionIds: string[]
): Promise<void> {
  if (isSupabaseActive()) return sbUpdateExamSelectedQuestions(examId, selectedQuestionIds);
  const cleaned = Array.from(new Set(selectedQuestionIds.filter(Boolean))).slice(0, 200);
  try {
    await updateDoc(doc(db, 'exams', examId), {
      selectedQuestionIds: cleaned,
      updatedAt: serverTimestamp(),
    });
    await rebuildExamPackage(examId);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `exams/${examId}`);
  }
}

export async function saveQuestion(
  question: Omit<Question, 'createdAt' | 'updatedAt'>,
  skipRebuild = false
): Promise<void> {
  if (isSupabaseActive()) return sbSaveQuestion(question, skipRebuild);
  const ref = doc(db, 'questions', question.id);
  try {
    const snap = await getDoc(ref);
    const payload: Record<string, unknown> = {
      id: question.id,
      examId: question.examId,
      narrativeId: question.narrativeId || '',
      orderIndex: question.orderIndex,
      type: question.type,
      prompt: question.prompt.slice(0, 15000),
      imageUrl: question.imageUrl.slice(0, 250000),
      options: question.options.slice(0, 12),
      correctOptionIds: question.correctOptionIds.slice(0, 12),
      essayKeywords: question.essayKeywords.slice(0, 20),
      matchingPairs: (question.matchingPairs || []).slice(0, 12),
      weight: Math.max(1, Math.min(100, question.weight || 1)),
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
    if (!skipRebuild) {
      const examSnap = await getDoc(doc(db, 'exams', question.examId));
      const examData = examSnap.exists() ? (examSnap.data() as Exam) : null;
      if (
        examData?.selectedQuestionIds &&
        examData.selectedQuestionIds.length > 0 &&
        !examData.selectedQuestionIds.includes(question.id)
      ) {
        await updateExamSelectedQuestions(question.examId, [
          ...examData.selectedQuestionIds,
          question.id,
        ]);
      } else {
        await rebuildExamPackage(question.examId);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `questions/${question.id}`);
  }
}

export async function saveQuestionsBulk(
  questions: Array<Omit<Question, 'createdAt' | 'updatedAt'>>,
  examId: string
): Promise<void> {
  if (isSupabaseActive()) return sbSaveQuestionsBulk(questions, examId);
  for (const q of questions) {
    await saveQuestion(q, true);
  }
  const examSnap = await getDoc(doc(db, 'exams', examId));
  const examData = examSnap.exists() ? (examSnap.data() as Exam) : null;
  if (examData?.selectedQuestionIds && examData.selectedQuestionIds.length > 0) {
    const merged = Array.from(
      new Set([...examData.selectedQuestionIds, ...questions.map((q) => q.id)])
    );
    await updateExamSelectedQuestions(examId, merged);
    return;
  }
  await rebuildExamPackage(examId);
}

export async function deleteQuestion(questionId: string, examId: string): Promise<void> {
  if (isSupabaseActive()) return sbDeleteQuestion(questionId, examId);
  try {
    await deleteDoc(doc(db, 'questions', questionId));
    const examSnap = await getDoc(doc(db, 'exams', examId));
    const examData = examSnap.exists() ? (examSnap.data() as Exam) : null;
    if (examData?.selectedQuestionIds && examData.selectedQuestionIds.includes(questionId)) {
      await updateExamSelectedQuestions(
        examId,
        examData.selectedQuestionIds.filter((id) => id !== questionId)
      );
      return;
    }
    await rebuildExamPackage(examId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `questions/${questionId}`);
  }
}

/**
 * Compiles all selected questions & narratives for an exam into a single-fetch package document
 * (without answer keys) + separate answer key document, and updates exam questionCount.
 */
export async function rebuildExamPackage(examId: string): Promise<void> {
  if (isSupabaseActive()) return sbRebuildExamPackage(examId);
  try {
    const examSnap = await getDoc(doc(db, 'exams', examId));
    if (!examSnap.exists()) return;
    const exam = examSnap.data() as Exam;
    const selectedIds = exam.selectedQuestionIds || [];

    let narratives: Narrative[] = [];
    let questions: Question[] = [];

    if (selectedIds.length > 0) {
      const [allQs, allNars] = await Promise.all([listAllQuestions(), listAllNarratives()]);
      const qMap = new Map(allQs.map((q) => [q.id, q]));
      questions = selectedIds
        .map((id, idx) => {
          const q = qMap.get(id);
          return q ? { ...q, orderIndex: idx + 1 } : null;
        })
        .filter((q): q is Question => Boolean(q));
      const narIds = new Set(questions.map((q) => q.narrativeId).filter(Boolean));
      narratives = allNars.filter((n) => n.examId === examId || narIds.has(n.id));
    } else {
      const [examNars, examQs] = await Promise.all([
        listNarrativesByExam(examId),
        listQuestionsByExam(examId),
      ]);
      narratives = examNars;
      questions = examQs;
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

    const batch = writeBatch(db);
    batch.set(doc(db, 'exam_packages', examId), {
      examId,
      title: exam.title,
      subject: exam.subject,
      gradeLevel: exam.gradeLevel,
      durationMinutes: exam.durationMinutes,
      kkm: exam.kkm ?? 75,
      narratives: pkgNarratives,
      questions: pkgQuestions,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'exam_answer_keys', examId), {
      examId,
      keys,
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'exams', examId), {
      questionCount: questions.length,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `exam_packages/${examId}`);
  }
}

export async function listStudents(): Promise<Student[]> {
  if (isSupabaseActive()) return sbListStudents();
  try {
    const snap = await getDocs(collection(db, 'students'));
    return snap.docs.map((d) => d.data() as Student);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'students');
  }
}

export async function saveStudentWithPassword(input: {
  nisn: string;
  name: string;
  gradeLevel: string;
  className: string;
  password: string;
}): Promise<void> {
  if (isSupabaseActive()) return sbSaveStudentWithPassword(input);
  const nisn = input.nisn.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  if (!nisn) throw new Error('NISN hanya boleh berisi huruf, angka, _ atau -.');
  const cleanName = input.name.trim().slice(0, 120);
  const cleanGrade = (input.gradeLevel.trim() || 'Umum').slice(0, 40);
  const cleanClass = (input.className.trim() || 'Umum').slice(0, 40);
  const cleanPassword = input.password.trim() || 'siswa123';
  const authHash = await sha256Hex(`${nisn}:${cleanPassword}`);
  const studentRef = doc(db, 'students', nisn);

  try {
    const existingSnap = await getDoc(studentRef);
    const batch = writeBatch(db);

    if (existingSnap.exists()) {
      const prevHash = existingSnap.data().authHash as string | undefined;
      if (prevHash && prevHash !== authHash) {
        batch.delete(doc(db, 'student_auth', prevHash));
      }
      batch.update(studentRef, {
        name: cleanName,
        gradeLevel: cleanGrade,
        className: cleanClass,
        authHash,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(studentRef, {
        nisn,
        name: cleanName,
        gradeLevel: cleanGrade,
        className: cleanClass,
        authHash,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'student_auth', authHash), {
      nisn,
      name: cleanName,
      gradeLevel: cleanGrade,
      className: cleanClass,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `students/${nisn}`);
  }
}

export async function saveStudentsBulk(
  inputs: Array<{
    nisn: string;
    name: string;
    gradeLevel: string;
    className: string;
    password: string;
  }>,
  onProgress?: (processed: number, total: number) => void
): Promise<{ importedCount: number }> {
  if (isSupabaseActive()) return sbSaveStudentsBulk(inputs, onProgress);
  const dedupedMap = new Map<
    string,
    { nisn: string; name: string; gradeLevel: string; className: string; password: string }
  >();

  for (const row of inputs) {
    const nisn = row.nisn.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    const name = row.name.trim().slice(0, 120);
    if (!nisn || !name) continue;
    dedupedMap.set(nisn, {
      nisn,
      name,
      gradeLevel: (row.gradeLevel.trim() || 'Umum').slice(0, 40),
      className: (row.className.trim() || 'Umum').slice(0, 40),
      password: row.password.trim() || 'siswa123',
    });
  }

  const normalizedRows = Array.from(dedupedMap.values());
  if (normalizedRows.length === 0) {
    throw new Error('Tidak ada data peserta valid untuk disimpan.');
  }

  try {
    const existingSnap = await getDocs(collection(db, 'students'));
    const existingAuthHashByNisn = new Map<string, string>();
    existingSnap.docs.forEach((d) => {
      const data = d.data() as Student;
      if (data.nisn) {
        existingAuthHashByNisn.set(data.nisn, data.authHash || '');
      }
    });

    const CHUNK_SIZE = 140; // Up to 3 writes per student => max 420 writes (< 500 batch limit)
    let processed = 0;

    for (let i = 0; i < normalizedRows.length; i += CHUNK_SIZE) {
      const chunk = normalizedRows.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);

      const hashes = await Promise.all(
        chunk.map((item) => sha256Hex(`${item.nisn}:${item.password}`))
      );

      chunk.forEach((item, idx) => {
        const authHash = hashes[idx];
        const studentRef = doc(db, 'students', item.nisn);
        const prevHash = existingAuthHashByNisn.get(item.nisn);

        if (prevHash !== undefined) {
          if (prevHash && prevHash !== authHash) {
            batch.delete(doc(db, 'student_auth', prevHash));
          }
          batch.update(studentRef, {
            name: item.name,
            gradeLevel: item.gradeLevel,
            className: item.className,
            authHash,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(studentRef, {
            nisn: item.nisn,
            name: item.name,
            gradeLevel: item.gradeLevel,
            className: item.className,
            authHash,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        batch.set(doc(db, 'student_auth', authHash), {
          nisn: item.nisn,
          name: item.name,
          gradeLevel: item.gradeLevel,
          className: item.className,
          updatedAt: serverTimestamp(),
        });
      });

      await batch.commit();
      processed += chunk.length;
      onProgress?.(processed, normalizedRows.length);
    }

    return { importedCount: normalizedRows.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'students');
  }
}

export async function deleteStudent(nisn: string): Promise<void> {
  if (isSupabaseActive()) return sbDeleteStudent(nisn);
  try {
    const snap = await getDoc(doc(db, 'students', nisn));
    const batch = writeBatch(db);
    if (snap.exists()) {
      const authHash = snap.data().authHash as string | undefined;
      if (authHash) {
        batch.delete(doc(db, 'student_auth', authHash));
      }
    }
    batch.delete(doc(db, 'students', nisn));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `students/${nisn}`);
  }
}

export async function authenticateStudentAndVerifyToken(params: {
  nisn: string;
  password: string;
  examId: string;
  token: string;
  tokenEnabled: boolean;
}): Promise<StudentSessionIdentity> {
  if (isSupabaseActive()) return sbAuthenticateStudentAndVerifyToken(params);
  const cleanNisn = params.nisn.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanNisn || !params.password) {
    throw new Error('Username/NISN dan Password wajib diisi.');
  }

  const authHash = await sha256Hex(`${cleanNisn}:${params.password.trim()}`);
  let studentData: StudentSessionIdentity | null = null;
  try {
    const studentSnap = await getDoc(doc(db, 'student_auth', authHash));
    if (!studentSnap.exists()) {
      throw new Error('NISN atau Password tidak sesuai. Periksa kembali data peserta Anda.');
    }
    const raw = studentSnap.data();
    studentData = {
      nisn: raw.nisn,
      name: raw.name,
      gradeLevel: raw.gradeLevel,
      className: raw.className,
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('NISN atau Password')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `student_auth/${authHash}`);
  }

  if (params.tokenEnabled) {
    const cleanToken = params.token.trim().toUpperCase();
    if (!cleanToken) {
      throw new Error('Token Ujian wajib dimasukkan untuk mata pelajaran ini.');
    }
    const tokenHash = await sha256Hex(`${params.examId}:${cleanToken}`);
    try {
      const tokenSnap = await getDoc(doc(db, 'exam_tokens', tokenHash));
      if (!tokenSnap.exists() || tokenSnap.data().active !== true) {
        throw new Error('Token Ujian tidak valid atau belum diaktifkan oleh Proktor.');
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('Token Ujian')) {
        throw error;
      }
      handleFirestoreError(error, OperationType.GET, `exam_tokens/${tokenHash}`);
    }
  }

  return studentData;
}

/**
 * Single-Fetch Payload: Retrieves entire exam package (questions + narratives) in 1 single query.
 */
export async function fetchExamPackageSingleQuery(examId: string): Promise<ExamPackage> {
  if (isSupabaseActive()) return sbFetchExamPackageSingleQuery(examId);
  const path = `exam_packages/${examId}`;
  try {
    const snap = await getDoc(doc(db, 'exam_packages', examId));
    if (!snap.exists()) {
      throw new Error('Paket soal belum tersedia untuk ujian ini. Hubungi Proktor.');
    }
    return snap.data() as ExamPackage;
  } catch (error) {
    if (error instanceof Error && error.message.includes('Paket soal')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function authenticateStudentCredentialsOnly(params: {
  nisn: string;
  password: string;
}): Promise<StudentSessionIdentity> {
  if (isSupabaseActive()) return sbAuthenticateStudentCredentialsOnly(params);
  const cleanNisn = params.nisn.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanNisn || !params.password) {
    throw new Error('Username/NISN dan Password wajib diisi.');
  }

  const authHash = await sha256Hex(`${cleanNisn}:${params.password.trim()}`);
  try {
    const studentSnap = await getDoc(doc(db, 'student_auth', authHash));
    if (!studentSnap.exists()) {
      throw new Error('NISN atau Password tidak sesuai. Periksa kembali data peserta Anda.');
    }
    const raw = studentSnap.data();
    return {
      nisn: raw.nisn,
      name: raw.name,
      gradeLevel: raw.gradeLevel,
      className: raw.className,
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('NISN atau Password')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `student_auth/${authHash}`);
  }
}

export async function getOrCreateExamSession(params: {
  exam: Exam;
  student: StudentSessionIdentity;
  questionOrder: string[];
  totalQuestions: number;
}): Promise<ExamSession> {
  if (isSupabaseActive()) return sbGetOrCreateExamSession(params);
  const ownerUid = auth.currentUser?.uid || params.student.nisn;

  const sessionId = `${params.exam.id}__${params.student.nisn}`;
  const sessionRef = doc(db, 'exam_sessions', sessionId);

  try {
    const existing = await getDoc(sessionRef);
    if (existing.exists()) {
      const data = existing.data() as ExamSession;
      if (data.status === 'locked_violation') {
        throw new Error(
          'Akun Anda berstatus TERKUNCI PELANGGARAN (3/3). Hubungi Proktor untuk membuka kunci ujian.'
        );
      }
      if (data.status === 'finished') {
        throw new Error(
          data.gradingStatus === 'graded'
            ? 'Anda sudah menyelesaikan ujian ini dan nilai telah dirilis. Buka menu "Lihat Hasil & Cetak PDF" untuk melihat nilai dan belajar kembali.'
            : 'Anda sudah menyelesaikan ujian ini. Jawaban sedang dalam proses penilaian oleh guru.'
        );
      }
      return data;
    }

    const newSession = {
      id: sessionId,
      examId: params.exam.id,
      examTitle: params.exam.title,
      subject: params.exam.subject,
      gradeLevel: params.exam.gradeLevel,
      nisn: params.student.nisn,
      studentName: params.student.name,
      className: params.student.className,
      ownerUid,
      status: 'in_progress' as const,
      gradingStatus: 'pending_manual' as const,
      violationCount: 0,
      answers: {},
      flaggedQuestions: [],
      questionOrder: params.questionOrder.slice(0, 200),
      answeredCount: 0,
      totalQuestions: params.totalQuestions,
      score: 0,
      correctCount: 0,
      manualScores: {},
      manualNotes: {},
      startedAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
      finishedAt: null,
    };

    await setDoc(sessionRef, newSession);
    return {
      ...newSession,
      startedAt: new Date(),
      lastActiveAt: new Date(),
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('TERKUNCI') || error.message.includes('sudah menyelesaikan'))
    ) {
      throw error;
    }
    if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
      throw new Error(
        'Sesi NISN ini sedang aktif di perangkat/akun lain. Minta Proktor melakukan Reset Login.'
      );
    }
    handleFirestoreError(error, OperationType.WRITE, `exam_sessions/${sessionId}`);
  }
}

export async function syncExamAnswers(
  sessionId: string,
  answers: Record<string, AnswerValue>,
  flaggedQuestions: string[],
  answeredCount: number
): Promise<void> {
  if (isSupabaseActive()) {
    return sbSyncExamAnswers(sessionId, answers, flaggedQuestions, answeredCount);
  }
  const path = `exam_sessions/${sessionId}`;
  try {
    await updateDoc(doc(db, 'exam_sessions', sessionId), {
      answers,
      flaggedQuestions: flaggedQuestions.slice(0, 200),
      answeredCount,
      lastActiveAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordViolationStrike(params: {
  sessionId: string;
  examId: string;
  nisn: string;
  studentName: string;
  type: ViolationType;
  detail: string;
  nextStrikeNumber: number;
}): Promise<void> {
  if (isSupabaseActive()) return sbRecordViolationStrike(params);
  const ownerUid = auth.currentUser?.uid || params.nisn;
  const clampedStrike = Math.max(1, Math.min(3, params.nextStrikeNumber));
  const nextStatus = clampedStrike >= 3 ? 'locked_violation' : 'violation_warning';
  const logId = generateId('vlog');

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'exam_sessions', params.sessionId), {
      status: nextStatus,
      violationCount: clampedStrike,
      lastActiveAt: serverTimestamp(),
    });
    batch.set(doc(db, 'violation_logs', logId), {
      id: logId,
      sessionId: params.sessionId,
      examId: params.examId,
      nisn: params.nisn,
      studentName: params.studentName.slice(0, 120),
      ownerUid,
      type: params.type,
      detail: params.detail.slice(0, 300),
      strikeNumber: clampedStrike,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `exam_sessions/${params.sessionId}`);
  }
}

export async function finishAndGradeExam(params: {
  sessionId: string;
  examId: string;
  answers: Record<string, AnswerValue>;
  flaggedQuestions: string[];
}): Promise<{
  answeredCount: number;
  totalQuestions: number;
  gradingStatus: 'pending_manual';
}> {
  if (isSupabaseActive()) {
    const keyDoc = await sbFetchAnswerKey(params.examId);
    const computed = computeExamResultScore({
      keys: keyDoc.keys,
      answers: params.answers,
    });
    const answeredCount = Object.values(params.answers).filter((v) =>
      isAnswerProvided(v)
    ).length;

    await sbFinishSessionUpdate({
      sessionId: params.sessionId,
      answers: params.answers,
      flaggedQuestions: params.flaggedQuestions,
      answeredCount,
      score: computed.score,
      correctCount: computed.correctCount,
      gradingStatus: 'pending_manual',
    });
    return {
      answeredCount,
      totalQuestions: computed.totalQuestions,
      gradingStatus: 'pending_manual',
    };
  }

  try {
    const keySnap = await getDoc(doc(db, 'exam_answer_keys', params.examId));
    if (!keySnap.exists()) {
      throw new Error('Kunci jawaban ujian tidak ditemukan.');
    }
    const keyDoc = keySnap.data() as ExamAnswerKey;
    const computed = computeExamResultScore({
      keys: keyDoc.keys,
      answers: params.answers,
    });
    const answeredCount = Object.values(params.answers).filter((v) =>
      isAnswerProvided(v)
    ).length;

    await updateDoc(doc(db, 'exam_sessions', params.sessionId), {
      answers: params.answers,
      flaggedQuestions: params.flaggedQuestions.slice(0, 200),
      answeredCount,
      status: 'finished',
      gradingStatus: 'pending_manual',
      score: computed.score,
      correctCount: computed.correctCount,
      lastActiveAt: serverTimestamp(),
      finishedAt: serverTimestamp(),
    });

    return {
      answeredCount,
      totalQuestions: computed.totalQuestions,
      gradingStatus: 'pending_manual',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `exam_sessions/${params.sessionId}`);
  }
}

export async function saveManualEssayGrades(params: {
  sessionId: string;
  examId: string;
  answers: Record<string, AnswerValue>;
  manualScores: Record<string, number>;
  manualNotes: Record<string, string>;
  publishResult: boolean;
}): Promise<{ score: number; correctCount: number; totalQuestions: number }> {
  const gradingStatus = params.publishResult ? 'graded' : 'pending_manual';

  if (isSupabaseActive()) {
    const keyDoc = await sbFetchAnswerKey(params.examId);
    const computed = computeExamResultScore({
      keys: keyDoc.keys,
      answers: params.answers,
      manualScores: params.manualScores,
    });
    await sbSaveManualEssayGrades({
      sessionId: params.sessionId,
      manualScores: params.manualScores,
      manualNotes: params.manualNotes,
      score: computed.score,
      correctCount: computed.correctCount,
      gradingStatus,
    });
    return {
      score: computed.score,
      correctCount: computed.correctCount,
      totalQuestions: computed.totalQuestions,
    };
  }

  try {
    const keySnap = await getDoc(doc(db, 'exam_answer_keys', params.examId));
    if (!keySnap.exists()) {
      throw new Error('Kunci jawaban ujian tidak ditemukan.');
    }
    const keyDoc = keySnap.data() as ExamAnswerKey;
    const computed = computeExamResultScore({
      keys: keyDoc.keys,
      answers: params.answers,
      manualScores: params.manualScores,
    });

    await updateDoc(doc(db, 'exam_sessions', params.sessionId), {
      manualScores: params.manualScores,
      manualNotes: params.manualNotes,
      score: computed.score,
      correctCount: computed.correctCount,
      gradingStatus,
      lastActiveAt: serverTimestamp(),
    });

    return {
      score: computed.score,
      correctCount: computed.correctCount,
      totalQuestions: computed.totalQuestions,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `exam_sessions/${params.sessionId}`);
  }
}

export async function fetchStudentExamResultForReview(params: {
  nisn: string;
  password: string;
  examId: string;
}): Promise<{
  student: StudentSessionIdentity;
  exam: Exam;
  session: ExamSession | null;
  pkg: ExamPackage | null;
  answerKey: ExamAnswerKey | null;
}> {
  const student = await authenticateStudentCredentialsOnly({
    nisn: params.nisn,
    password: params.password,
  });
  const sessionId = `${params.examId}__${student.nisn}`;

  if (isSupabaseActive()) {
    const [exam, session] = await Promise.all([
      sbFetchExamById(params.examId),
      sbFetchStudentSessionById(sessionId),
    ]);
    if (!exam) {
      throw new Error('Data ujian tidak ditemukan.');
    }
    if (!session || session.status !== 'finished' || session.gradingStatus !== 'graded') {
      return { student, exam, session, pkg: null, answerKey: null };
    }
    const [pkg, answerKey] = await Promise.all([
      sbFetchExamPackageSingleQuery(params.examId),
      sbFetchAnswerKey(params.examId),
    ]);
    return { student, exam, session, pkg, answerKey };
  }

  try {
    const [examSnap, sessionSnap] = await Promise.all([
      getDoc(doc(db, 'exams', params.examId)),
      getDoc(doc(db, 'exam_sessions', sessionId)),
    ]);
    if (!examSnap.exists()) {
      throw new Error('Data ujian tidak ditemukan.');
    }
    const exam = examSnap.data() as Exam;
    const session = sessionSnap.exists() ? (sessionSnap.data() as ExamSession) : null;
    if (!session || session.status !== 'finished' || session.gradingStatus !== 'graded') {
      return { student, exam, session, pkg: null, answerKey: null };
    }
    const [pkgSnap, keySnap] = await Promise.all([
      getDoc(doc(db, 'exam_packages', params.examId)),
      getDoc(doc(db, 'exam_answer_keys', params.examId)),
    ]);
    return {
      student,
      exam,
      session,
      pkg: pkgSnap.exists() ? (pkgSnap.data() as ExamPackage) : null,
      answerKey: keySnap.exists() ? (keySnap.data() as ExamAnswerKey) : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `exam_sessions/${sessionId}`);
  }
}

export function subscribeLiveSessions(
  onData: (sessions: ExamSession[]) => void
): Unsubscribe {
  if (isSupabaseActive()) return sbSubscribeLiveSessions(onData);
  return onSnapshot(
    collection(db, 'exam_sessions'),
    (snap) => {
      const list = snap.docs.map((d) => d.data() as ExamSession);
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'exam_sessions')
  );
}

export function subscribeViolationLogs(
  onData: (logs: ViolationLog[]) => void
): Unsubscribe {
  if (isSupabaseActive()) return sbSubscribeViolationLogs(onData);
  const q = query(collection(db, 'violation_logs'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as ViolationLog));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'violation_logs')
  );
}

export function subscribeMySessionStatus(
  sessionId: string,
  onData: (session: ExamSession | null) => void
): Unsubscribe {
  if (isSupabaseActive()) return sbSubscribeMySessionStatus(sessionId, onData);
  return onSnapshot(
    doc(db, 'exam_sessions', sessionId),
    (snap) => {
      onData(snap.exists() ? (snap.data() as ExamSession) : null);
    },
    (error) => handleFirestoreError(error, OperationType.GET, `exam_sessions/${sessionId}`)
  );
}

export async function adminResetStudentLogin(sessionId: string): Promise<void> {
  if (isSupabaseActive()) return sbAdminResetStudentLogin(sessionId);
  try {
    await deleteDoc(doc(db, 'exam_sessions', sessionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `exam_sessions/${sessionId}`);
  }
}

export async function adminUnlockViolation(sessionId: string): Promise<void> {
  if (isSupabaseActive()) return sbAdminUnlockViolation(sessionId);
  try {
    await updateDoc(doc(db, 'exam_sessions', sessionId), {
      status: 'in_progress',
      violationCount: 0,
      lastActiveAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `exam_sessions/${sessionId}`);
  }
}

/**
 * Migrates existing exams, tokens, narratives, questions, packages, answer keys, and students
 * from Firebase Firestore into the configured Supabase PostgreSQL database.
 */
export async function migrateFirestoreToSupabase(): Promise<{
  exams: number;
  narratives: number;
  questions: number;
  students: number;
}> {
  const sb = getActiveSupabaseClient();
  const [examsSnap, secretsSnap, studentsSnap] = await Promise.all([
    getDocs(collection(db, 'exams')),
    getDocs(collection(db, 'exam_admin_secrets')),
    getDocs(collection(db, 'students')),
  ]);

  const now = new Date().toISOString();
  const examsList = examsSnap.docs.map((d) => d.data() as Exam);
  const secretsByExam = new Map<string, string>();
  secretsSnap.docs.forEach((d) => {
    const data = d.data() as { examId?: string; token?: string };
    if (data.examId && data.token) secretsByExam.set(data.examId, data.token);
  });

  if (examsList.length > 0) {
    const { error } = await sb.from('exams').upsert(
      examsList.map((ex) => ({
        id: ex.id,
        title: ex.title,
        subject: ex.subject,
        grade_level: ex.gradeLevel,
        duration_minutes: ex.durationMinutes,
        token_enabled: ex.tokenEnabled,
        is_active: ex.isActive,
        question_count: ex.questionCount,
        created_by: ex.createdBy || 'admin',
        updated_at: now,
      }))
    );
    if (error) throw new Error(`Gagal migrasi jadwal ujian: ${error.message}`);

    for (const ex of examsList) {
      const tokenPlain = secretsByExam.get(ex.id);
      if (tokenPlain) {
        const tokenHash = await sha256Hex(`${ex.id}:${tokenPlain.toUpperCase()}`);
        await sb.from('exam_admin_secrets').upsert({
          exam_id: ex.id,
          token: tokenPlain.toUpperCase(),
          updated_at: now,
        });
        await sb.from('exam_tokens').upsert({
          token_hash: tokenHash,
          exam_id: ex.id,
          active: ex.isActive && ex.tokenEnabled,
          updated_at: now,
        });
      }
    }
  }

  let narrativeTotal = 0;
  let questionTotal = 0;

  for (const ex of examsList) {
    const [narSnap, qSnap] = await Promise.all([
      getDocs(query(collection(db, 'narratives'), where('examId', '==', ex.id))),
      getDocs(query(collection(db, 'questions'), where('examId', '==', ex.id))),
    ]);

    const nars = narSnap.docs.map((d) => d.data() as Narrative);
    if (nars.length > 0) {
      await sbSaveNarrativesBulk(nars, ex.id, true);
      narrativeTotal += nars.length;
    }

    const qs = qSnap.docs.map((d) => d.data() as Question);
    if (qs.length > 0) {
      await sbSaveQuestionsBulk(qs, ex.id);
      questionTotal += qs.length;
    } else {
      await sbRebuildExamPackage(ex.id);
    }
  }

  const studentsList = studentsSnap.docs.map((d) => d.data() as Student);
  if (studentsList.length > 0) {
    await sb.from('students').upsert(
      studentsList.map((st) => ({
        nisn: st.nisn,
        name: st.name,
        grade_level: st.gradeLevel,
        class_name: st.className,
        auth_hash: st.authHash,
        updated_at: now,
      }))
    );
    await sb.from('student_auth').upsert(
      studentsList.map((st) => ({
        auth_hash: st.authHash,
        nisn: st.nisn,
        name: st.name,
        grade_level: st.gradeLevel,
        class_name: st.className,
        updated_at: now,
      }))
    );
  }

  return {
    exams: examsList.length,
    narratives: narrativeTotal,
    questions: questionTotal,
    students: studentsList.length,
  };
}

export function computeItemAnalysis(
  questions: Question[],
  sessions: ExamSession[]
): ItemAnalysisRow[] {
  const finishedSessions = sessions.filter((s) => s.status === 'finished');
  return questions.map((q) => {
    let attempts = 0;
    let correct = 0;

    for (const s of finishedSessions) {
      const ans = s.answers?.[q.id];
      if (!isAnswerProvided(ans)) continue;
      attempts += 1;

      const manualScore = s.manualScores?.[q.id];
      if (q.type === 'esai_uraian' || typeof manualScore === 'number') {
        if (typeof manualScore === 'number' && manualScore >= (q.weight || 1) * 0.6) {
          correct += 1;
        }
        continue;
      }

      const res = gradeQuestionAnswer(
        {
          type: q.type,
          correctOptionIds: q.correctOptionIds,
          essayKeywords: q.essayKeywords,
          matchingPairs: q.matchingPairs,
          weight: q.weight,
        },
        ans
      );
      if (res.isFullyCorrect) correct += 1;
    }

    const accuracyPercent = attempts > 0 ? Math.round((correct / attempts) * 100) : 0;
    let difficultyLabel: ItemAnalysisRow['difficultyLabel'] = 'Belum Ada Data';
    if (attempts > 0) {
      if (accuracyPercent >= 70) difficultyLabel = 'Mudah';
      else if (accuracyPercent >= 35) difficultyLabel = 'Sedang';
      else difficultyLabel = 'Sukar';
    }

    return {
      questionId: q.id,
      orderIndex: q.orderIndex,
      type: q.type,
      promptSnippet: q.prompt.replace(/\$\$?[^$]+\$\$?/g, '[Rumus]').slice(0, 90),
      totalAttempts: attempts,
      correctCount: correct,
      accuracyPercent,
      difficultyLabel,
    };
  });
}
