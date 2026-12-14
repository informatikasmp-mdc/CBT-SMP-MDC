export type QuestionType =
  | 'pg'
  | 'pg_kompleks'
  | 'true_false'
  | 'fill_in_blank'
  | 'matching'
  | 'ordering'
  | 'esai'
  | 'esai_uraian';

export type ExamSessionStatus =
  | 'not_started'
  | 'in_progress'
  | 'violation_warning'
  | 'locked_violation'
  | 'finished';

export type GradingStatus = 'pending_manual' | 'graded';

export type ViolationType =
  | 'tab_switch'
  | 'window_blur'
  | 'fullscreen_exit'
  | 'blocked_shortcut'
  | 'context_menu';

export type FontSizeOption = 'small' | 'medium' | 'large';

export interface AdminUser {
  uid: string;
  email: string;
  name: string;
  role: 'superadmin' | 'teacher';
  createdAt?: unknown;
}

export interface Exam {
  id: string;
  title: string;
  subject: string;
  gradeLevel: string;
  durationMinutes: number;
  kkm?: number;
  tokenEnabled: boolean;
  isActive: boolean;
  questionCount: number;
  selectedQuestionIds?: string[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExamAdminSecret {
  examId: string;
  token: string;
  updatedAt?: unknown;
}

export interface Narrative {
  id: string;
  examId: string;
  title: string;
  content: string;
  imageUrl: string;
  videoUrl?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuestionOption {
  id: string;
  text: string;
}

export interface MatchingPair {
  id: string;
  left: string;
  right: string;
}

export interface Question {
  id: string;
  examId: string;
  narrativeId: string;
  orderIndex: number;
  type: QuestionType;
  prompt: string;
  imageUrl: string;
  options: QuestionOption[];
  correctOptionIds: string[];
  essayKeywords: string[];
  matchingPairs?: MatchingPair[];
  weight: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PackageQuestion {
  id: string;
  narrativeId: string;
  orderIndex: number;
  type: QuestionType;
  prompt: string;
  imageUrl: string;
  options: QuestionOption[];
  matchingPairs?: MatchingPair[];
  weight: number;
}

export interface PackageNarrative {
  id: string;
  title: string;
  content: string;
  imageUrl: string;
  videoUrl?: string;
}

export interface ExamPackage {
  examId: string;
  title: string;
  subject: string;
  gradeLevel: string;
  durationMinutes: number;
  kkm?: number;
  narratives: PackageNarrative[];
  questions: PackageQuestion[];
  updatedAt?: unknown;
}

export interface AnswerKeyEntry {
  type: QuestionType;
  correctOptionIds: string[];
  essayKeywords: string[];
  matchingPairs?: MatchingPair[];
  weight: number;
}

export interface ExamAnswerKey {
  examId: string;
  keys: Record<string, AnswerKeyEntry>;
  updatedAt?: unknown;
}

export interface Student {
  nisn: string;
  name: string;
  gradeLevel: string;
  className: string;
  authHash: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudentSessionIdentity {
  nisn: string;
  name: string;
  gradeLevel: string;
  className: string;
}

export type AnswerValue = string | string[] | Record<string, string>;

export interface ExamSession {
  id: string;
  examId: string;
  examTitle: string;
  subject: string;
  gradeLevel: string;
  nisn: string;
  studentName: string;
  className: string;
  ownerUid: string;
  status: ExamSessionStatus;
  gradingStatus?: GradingStatus;
  violationCount: number;
  answers: Record<string, AnswerValue>;
  flaggedQuestions: string[];
  questionOrder: string[];
  answeredCount: number;
  totalQuestions: number;
  score: number;
  correctCount: number;
  manualScores?: Record<string, number>;
  manualNotes?: Record<string, string>;
  startedAt?: unknown;
  lastActiveAt?: unknown;
  finishedAt?: unknown;
}

export interface ViolationLog {
  id: string;
  sessionId: string;
  examId: string;
  nisn: string;
  studentName: string;
  ownerUid: string;
  type: ViolationType;
  detail: string;
  strikeNumber: number;
  createdAt?: unknown;
}

export interface LocalExamCache {
  sessionId: string;
  examId: string;
  nisn: string;
  studentName: string;
  className: string;
  gradeLevel: string;
  startedAtMs: number;
  durationMinutes: number;
  shuffledQuestions: PackageQuestion[];
  narrativesMap: Record<string, PackageNarrative>;
  answers: Record<string, AnswerValue>;
  flaggedQuestions: string[];
  currentIndex: number;
}

export interface ItemAnalysisRow {
  questionId: string;
  orderIndex: number;
  type: QuestionType;
  promptSnippet: string;
  totalAttempts: number;
  correctCount: number;
  accuracyPercent: number;
  difficultyLabel: 'Mudah' | 'Sedang' | 'Sukar' | 'Belum Ada Data';
}

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  pg: 'Pilihan Ganda',
  pg_kompleks: 'Pilihan Ganda Kompleks',
  true_false: 'Benar / Salah',
  fill_in_blank: 'Isian Rumpang (Fill in the Blank)',
  matching: 'Menjodohkan (Mix & Match)',
  ordering: 'Pengurutan (Ordering)',
  esai: 'Esai Singkat (Kata Kunci)',
  esai_uraian: 'Esai Uraian Panjang (Nilai Manual)',
};
