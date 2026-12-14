import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpenCheck,
  CalendarClock,
  Database,
  Download,
  Edit3,
  FileDown,
  FileSpreadsheet,
  FileText,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { AdminPasswordPanel } from '../components/admin/AdminPasswordPanel';
import { DocxImportModal } from '../components/admin/DocxImportModal';
import { EssayGradingModal } from '../components/admin/EssayGradingModal';
import { ExcelImporter } from '../components/admin/ExcelImporter';
import { LiveMonitorTable } from '../components/admin/LiveMonitorTable';
import { NarrativeEditor } from '../components/admin/NarrativeEditor';
import { QuestionBankBuilder } from '../components/admin/QuestionBankBuilder';
import { QuestionEditor } from '../components/admin/QuestionEditor';
import { QuizGeneratorImportModal } from '../components/admin/QuizGeneratorImportModal';
import { StudentExcelImportModal } from '../components/admin/StudentExcelImportModal';
import { SupabaseSettingsPanel } from '../components/admin/SupabaseSettingsPanel';
import { Button } from '../components/common/Button';
import { MathRenderer } from '../components/common/MathRenderer';
import { Modal } from '../components/common/Modal';
import { generateId } from '../lib/crypto';
import { exportExamToDocx, exportExamToPdf } from '../lib/examExporter';
import { isSupabaseActive } from '../lib/supabaseConfig';
import {
  downloadStudentSpreadsheetTemplate,
  exportStudentsRosterExcel,
} from '../lib/studentSpreadsheet';
import {
  adminResetStudentLogin,
  adminUnlockViolation,
  computeItemAnalysis,
  deleteExamCascade,
  deleteNarrative,
  deleteQuestion,
  deleteStudent,
  getExamSecretToken,
  listAllExams,
  listAllNarratives,
  listAllQuestions,
  listNarrativesByExam,
  listQuestionsByExam,
  listStudents,
  saveExamWithToken,
  saveNarrative,
  saveNarrativesBulk,
  saveQuestion,
  saveQuestionsBulk,
  saveStudentsBulk,
  saveStudentWithPassword,
  subscribeLiveSessions,
  subscribeViolationLogs,
  updateExamSelectedQuestions,
} from '../lib/supabase';
import {
  Exam,
  ExamSession,
  Narrative,
  Question,
  QUESTION_TYPE_LABELS,
  Student,
  ViolationLog,
} from '../types/database';

interface AdminDashboardProps {
  user: User | null;
  isFirebaseAdmin: boolean;
  initialTab?: AdminTab;
  recoveredViaGoogle?: boolean;
  onClearGoogleRecovery?: () => void;
  onConnectGoogleAdmin: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export type AdminTab =
  | 'monitor'
  | 'exams'
  | 'bank'
  | 'students'
  | 'analysis'
  | 'database'
  | 'security';

function generateRandomToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  user,
  isFirebaseAdmin,
  initialTab = 'monitor',
  recoveredViaGoogle = false,
  onClearGoogleRecovery,
  onConnectGoogleAdmin,
  onSignOut,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const [exams, setExams] = useState<Exam[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [examTokensMap, setExamTokensMap] = useState<Record<string, string>>({});
  const [narratives, setNarratives] = useState<Narrative[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [allBankQuestions, setAllBankQuestions] = useState<Question[]>([]);
  const [allBankNarratives, setAllBankNarratives] = useState<Narrative[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [sessions, setSessions] = useState<ExamSession[]>([]);
  const [violationLogs, setViolationLogs] = useState<ViolationLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [dbRevision, setDbRevision] = useState(0);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [googleConnectError, setGoogleConnectError] = useState<string | null>(null);

  // Modals & Forms
  const [examModalOpen, setExamModalOpen] = useState(false);
  const [editingExam, setEditingExam] = useState<Exam | null>(null);
  const [examForm, setExamForm] = useState({
    title: '',
    subject: '',
    gradeLevel: 'XII IPA',
    durationMinutes: 60,
    kkm: 75,
    token: generateRandomToken(),
    tokenEnabled: true,
    isActive: true,
  });

  const [bankSubView, setBankSubView] = useState<'list' | 'package_builder'>('list');
  const [gradingSession, setGradingSession] = useState<ExamSession | null>(null);
  const [questionModalOpen, setQuestionModalOpen] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<Question | null>(null);
  const [narrativeModalOpen, setNarrativeModalOpen] = useState(false);
  const [editingNarrative, setEditingNarrative] = useState<Narrative | null>(null);
  const [docxImportModalOpen, setDocxImportModalOpen] = useState(false);
  const [quizImportModalOpen, setQuizImportModalOpen] = useState(false);
  const [includeAnswerKeyInExport, setIncludeAnswerKeyInExport] = useState(true);
  const [exportingFormat, setExportingFormat] = useState<'docx' | 'pdf' | null>(null);
  const [bankFeedback, setBankFeedback] = useState<string | null>(null);

  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [studentExcelModalOpen, setStudentExcelModalOpen] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');
  const [studentFeedback, setStudentFeedback] = useState<string | null>(null);
  const [studentForm, setStudentForm] = useState({
    nisn: '',
    name: '',
    gradeLevel: 'XII IPA',
    className: 'XII IPA 1',
    password: '',
  });

  const canReadAdminData = isSupabaseActive() || isFirebaseAdmin;

  const loadExamsAndStudents = useCallback(async () => {
    if (!isSupabaseActive() && !isFirebaseAdmin) {
      setExams([]);
      setStudents([]);
      setAllBankQuestions([]);
      setAllBankNarratives([]);
      setExamTokensMap({});
      setSelectedExamId('');
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [examList, studentList, globalQs, globalNars] = await Promise.all([
        listAllExams(),
        listStudents(),
        listAllQuestions(),
        listAllNarratives(),
      ]);
      setExams(examList);
      setStudents(studentList);
      setAllBankQuestions(globalQs);
      setAllBankNarratives(globalNars);

      const tokens: Record<string, string> = {};
      await Promise.all(
        examList.map(async (ex) => {
          tokens[ex.id] = await getExamSecretToken(ex.id);
        })
      );
      setExamTokensMap(tokens);

      if (examList.length > 0) {
        setSelectedExamId((prev) =>
          prev && examList.some((e) => e.id === prev) ? prev : examList[0].id
        );
      } else {
        setSelectedExamId('');
      }
    } finally {
      setLoading(false);
    }
  }, [isFirebaseAdmin]);

  const loadBankForSelectedExam = useCallback(
    async (examId: string) => {
      if (!examId || (!isSupabaseActive() && !isFirebaseAdmin)) {
        setNarratives([]);
        setQuestions([]);
        return;
      }
      const [nars, qs, globalQs, globalNars] = await Promise.all([
        listNarrativesByExam(examId),
        listQuestionsByExam(examId),
        listAllQuestions(),
        listAllNarratives(),
      ]);
      setNarratives(nars);
      setQuestions(qs);
      setAllBankQuestions(globalQs);
      setAllBankNarratives(globalNars);
    },
    [isFirebaseAdmin]
  );

  useEffect(() => {
    void loadExamsAndStudents();
  }, [loadExamsAndStudents, dbRevision]);

  useEffect(() => {
    void loadBankForSelectedExam(selectedExamId);
  }, [selectedExamId, loadBankForSelectedExam]);

  useEffect(() => {
    if (!canReadAdminData) {
      setSessions([]);
      setViolationLogs([]);
      return;
    }
    const unsubSessions = subscribeLiveSessions(setSessions);
    const unsubLogs = subscribeViolationLogs(setViolationLogs);
    return () => {
      unsubSessions();
      unsubLogs();
    };
  }, [dbRevision, canReadAdminData]);

  const selectedExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || null,
    [exams, selectedExamId]
  );

  const compiledPackageQuestions = useMemo(() => {
    if (!selectedExam?.selectedQuestionIds || selectedExam.selectedQuestionIds.length === 0) {
      return questions;
    }
    const qMap = new Map(allBankQuestions.map((q) => [q.id, q]));
    return selectedExam.selectedQuestionIds
      .map((id, idx) => {
        const q = qMap.get(id);
        return q ? { ...q, orderIndex: idx + 1 } : null;
      })
      .filter((q): q is Question => Boolean(q));
  }, [selectedExam, questions, allBankQuestions]);

  const compiledPackageNarratives = useMemo(() => {
    if (!selectedExam?.selectedQuestionIds || selectedExam.selectedQuestionIds.length === 0) {
      return narratives;
    }
    const narIds = new Set(compiledPackageQuestions.map((q) => q.narrativeId).filter(Boolean));
    return allBankNarratives.filter(
      (n) => n.examId === selectedExam.id || narIds.has(n.id)
    );
  }, [selectedExam, narratives, compiledPackageQuestions, allBankNarratives]);

  const gradingExam = useMemo(
    () => (gradingSession ? exams.find((ex) => ex.id === gradingSession.examId) || null : null),
    [gradingSession, exams]
  );

  const gradingQuestions = useMemo(() => {
    if (!gradingSession) return [];
    const ex = gradingExam;
    if (ex?.selectedQuestionIds && ex.selectedQuestionIds.length > 0) {
      const qMap = new Map(allBankQuestions.map((q) => [q.id, q]));
      return ex.selectedQuestionIds
        .map((id, idx) => {
          const q = qMap.get(id);
          return q ? { ...q, orderIndex: idx + 1 } : null;
        })
        .filter((q): q is Question => Boolean(q));
    }
    return allBankQuestions
      .filter((q) => q.examId === gradingSession.examId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
  }, [gradingSession, gradingExam, allBankQuestions]);

  const itemAnalysis = useMemo(
    () =>
      computeItemAnalysis(
        compiledPackageQuestions,
        sessions.filter((s) => s.examId === selectedExamId)
      ),
    [compiledPackageQuestions, sessions, selectedExamId]
  );

  const monitorStats = useMemo(() => {
    return {
      total: sessions.length,
      active: sessions.filter((s) => s.status === 'in_progress').length,
      flagged: sessions.filter(
        (s) => s.status === 'violation_warning' || s.status === 'locked_violation'
      ).length,
      pendingGrading: sessions.filter(
        (s) => s.status === 'finished' && s.gradingStatus !== 'graded'
      ).length,
      finished: sessions.filter((s) => s.status === 'finished').length,
    };
  }, [sessions]);

  const openNewExamModal = () => {
    setEditingExam(null);
    setExamForm({
      title: '',
      subject: '',
      gradeLevel: 'XII IPA',
      durationMinutes: 60,
      kkm: 75,
      token: generateRandomToken(),
      tokenEnabled: true,
      isActive: true,
    });
    setExamModalOpen(true);
  };

  const openEditExamModal = (ex: Exam) => {
    setEditingExam(ex);
    setExamForm({
      title: ex.title,
      subject: ex.subject,
      gradeLevel: ex.gradeLevel,
      durationMinutes: ex.durationMinutes,
      kkm: ex.kkm ?? 75,
      token: examTokensMap[ex.id] || generateRandomToken(),
      tokenEnabled: ex.tokenEnabled,
      isActive: ex.isActive,
    });
    setExamModalOpen(true);
  };

  const handleSaveExam = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = editingExam?.id || generateId('exam');
    const prevToken = editingExam ? examTokensMap[editingExam.id] : undefined;
    await saveExamWithToken(
      {
        id,
        title: examForm.title.trim(),
        subject: examForm.subject.trim(),
        gradeLevel: examForm.gradeLevel.trim(),
        durationMinutes: examForm.durationMinutes,
        kkm: examForm.kkm,
        tokenEnabled: examForm.tokenEnabled,
        isActive: examForm.isActive,
        questionCount: editingExam?.questionCount || 0,
        selectedQuestionIds: editingExam?.selectedQuestionIds,
      },
      examForm.token,
      prevToken
    );
    setExamModalOpen(false);
    await loadExamsAndStudents();
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveStudentWithPassword(studentForm);
    setStudentModalOpen(false);
    setStudentForm({
      nisn: '',
      name: '',
      gradeLevel: 'XII IPA',
      className: 'XII IPA 1',
      password: '',
    });
    await loadExamsAndStudents();
  };

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'monitor', label: 'Proktor Real-Time', icon: <Activity className="h-4 w-4" /> },
    { id: 'exams', label: 'Jadwal & Token', icon: <CalendarClock className="h-4 w-4" /> },
    { id: 'bank', label: 'Bank Soal & Wacana', icon: <BookOpenCheck className="h-4 w-4" /> },
    { id: 'students', label: 'Data Peserta', icon: <Users className="h-4 w-4" /> },
    { id: 'analysis', label: 'Analisis & Excel', icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'database', label: 'Koneksi Supabase', icon: <Database className="h-4 w-4" /> },
    { id: 'security', label: 'Password Admin', icon: <Lock className="h-4 w-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-3">
          <img
            src="/assets/aistudio/index_bb99a570.png"
            alt="Logo CBT - MDC"
            className="h-9 w-auto max-w-[68px] object-contain shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-base font-bold text-slate-950 tracking-tight truncate">
              CBT - MDC
            </h1>
            <p className="text-xs text-slate-500 truncate max-w-[140px]">
              {user?.email || 'Admin / Proktor'}
            </p>
          </div>
        </div>

        <nav className="flex lg:flex-col overflow-x-auto p-3 gap-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                activeTab === item.id
                  ? 'bg-[#1e4e8c] text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="mt-auto hidden lg:flex flex-col gap-2 border-t border-slate-200 p-4">
          <Button variant="ghost" size="sm" onClick={onSignOut}>
            <LogOut className="h-4 w-4" />
            Keluar Akun
          </Button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="border-b border-slate-200 bg-white px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="text-sm font-medium text-slate-600">
            Dashboard Operator <span aria-hidden="true">/</span>{' '}
            <span className="font-bold text-slate-950">
              {navItems.find((n) => n.id === activeTab)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2.5 lg:hidden">
            <Button size="sm" variant="ghost" onClick={onSignOut}>
              <LogOut className="h-4 w-4" />
              Keluar Akun
            </Button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-6xl w-full mx-auto space-y-6">
          {!canReadAdminData && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-amber-950">
                    Koneksi Database Firebase Memerlukan Verifikasi Akun Google Admin
                  </p>
                  <p className="text-xs text-amber-900">
                    Anda sudah masuk sebagai Admin menggunakan password. Karena database aktif saat
                    ini adalah Firebase Firestore, hubungkan akun Google Admin sekali untuk
                    mengakses/menyimpan data, atau aktifkan database Supabase di menu Koneksi
                    Supabase.
                  </p>
                  {googleConnectError && (
                    <p className="text-xs font-semibold text-red-700">{googleConnectError}</p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={connectingGoogle}
                  onClick={async () => {
                    setGoogleConnectError(null);
                    setConnectingGoogle(true);
                    try {
                      await onConnectGoogleAdmin();
                    } catch (err) {
                      setGoogleConnectError(
                        err instanceof Error ? err.message : 'Gagal menghubungkan akun Google Admin.'
                      );
                    } finally {
                      setConnectingGoogle(false);
                    }
                  }}
                >
                  <span>
                    {connectingGoogle ? 'Menghubungkan...' : 'Hubungkan Akun Google Admin'}
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setActiveTab('database')}
                >
                  <span>Pengaturan Supabase</span>
                </Button>
              </div>
            </div>
          )}

          {loading ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              Memuat data CBT sekolah...
            </div>
          ) : (
            <>
              {/* TAB 1: LIVE PROCTOR MONITOR */}
              {activeTab === 'monitor' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-medium text-slate-500">Total Sesi Ujian</p>
                      <p className="text-2xl font-bold font-mono-tabular text-slate-950 mt-1">
                        {monitorStats.total}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-medium text-slate-500">Sedang Mengerjakan</p>
                      <p className="text-2xl font-bold font-mono-tabular text-[#1e4e8c] mt-1">
                        {monitorStats.active}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-medium text-slate-500">Pelanggaran / Terkunci</p>
                      <p className="text-2xl font-bold font-mono-tabular text-red-700 mt-1">
                        {monitorStats.flagged}
                      </p>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                      <p className="text-xs font-medium text-amber-800">Perlu Koreksi / Rilis</p>
                      <p className="text-2xl font-bold font-mono-tabular text-amber-900 mt-1">
                        {monitorStats.pendingGrading}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-medium text-slate-500">Selesai</p>
                      <p className="text-2xl font-bold font-mono-tabular text-emerald-700 mt-1">
                        {monitorStats.finished}
                      </p>
                    </div>
                  </div>

                  {exams.filter((e) => e.isActive).length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-xs font-semibold text-slate-500">
                          Token Ujian Aktif (Siap Ditayangkan ke Siswa)
                        </p>
                        <div className="mt-1 flex flex-wrap gap-4">
                          {exams
                            .filter((e) => e.isActive)
                            .map((ex) => (
                              <div key={ex.id} className="text-sm text-slate-800">
                                <span className="font-semibold">{ex.subject}:</span>{' '}
                                <span className="font-mono-tabular font-bold text-[#1a365d]">
                                  {ex.tokenEnabled ? examTokensMap[ex.id] || '—' : 'Tanpa Token'}
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                    </div>
                  )}

                  <LiveMonitorTable
                    sessions={sessions}
                    violationLogs={violationLogs}
                    exams={exams}
                    onResetLogin={adminResetStudentLogin}
                    onUnlockViolation={adminUnlockViolation}
                    onGradeSession={(session) => setGradingSession(session)}
                  />
                </div>
              )}

              {/* TAB 2: EXAMS & TOKEN */}
              {activeTab === 'exams' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold text-slate-900">
                      Daftar Jadwal &amp; Token Ujian
                    </h2>
                    <Button variant="primary" size="sm" onClick={openNewExamModal}>
                      <Plus className="h-4 w-4" />
                      Buat Jadwal Ujian
                    </Button>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                          <tr>
                            <th className="px-4 py-3">Judul &amp; Mapel</th>
                            <th className="px-4 py-3">Jenjang</th>
                            <th className="px-4 py-3 text-right">Durasi</th>
                            <th className="px-4 py-3 text-right">KKM</th>
                            <th className="px-4 py-3 text-right">Soal</th>
                            <th className="px-4 py-3">Token Rilis</th>
                            <th className="px-4 py-3">Status</th>
                            <th className="px-4 py-3 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {exams.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                                Belum ada jadwal ujian. Klik &ldquo;Buat Jadwal Ujian&rdquo; untuk
                                menambahkan jadwal baru.
                              </td>
                            </tr>
                          ) : (
                            exams.map((ex) => (
                              <tr key={ex.id} className="hover:bg-slate-50">
                                <td className="px-4 py-3">
                                  <div className="font-semibold text-slate-900">{ex.title}</div>
                                  <div className="text-xs text-slate-500">{ex.subject}</div>
                                </td>
                                <td className="px-4 py-3 text-slate-700">{ex.gradeLevel}</td>
                                <td className="px-4 py-3 text-right font-mono-tabular">
                                  {ex.durationMinutes} mnt
                                </td>
                                <td className="px-4 py-3 text-right font-mono-tabular font-semibold text-slate-800">
                                  {ex.kkm ?? 75}
                                </td>
                                <td className="px-4 py-3 text-right font-mono-tabular">
                                  {ex.questionCount}
                                </td>
                                <td className="px-4 py-3 font-mono-tabular font-bold text-[#1a365d]">
                                  {ex.tokenEnabled ? examTokensMap[ex.id] || '—' : 'Nonaktif'}
                                </td>
                                <td className="px-4 py-3 text-xs font-semibold">
                                  {ex.isActive ? (
                                    <span className="text-emerald-700">Aktif</span>
                                  ) : (
                                    <span className="text-slate-500">Draf</span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <div className="inline-flex items-center gap-2">
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      onClick={() => openEditExamModal(ex)}
                                    >
                                      <Edit3 className="h-3.5 w-3.5" />
                                      Edit
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      onClick={async () => {
                                        await deleteExamCascade(ex.id);
                                        await loadExamsAndStudents();
                                      }}
                                    >
                                      <Trash2 className="h-3.5 w-3.5 text-red-600" />
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: QUESTION BANK */}
              {activeTab === 'bank' && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="text-xs font-semibold text-slate-700">
                        Pilih Ujian:
                      </label>
                      <select
                        value={selectedExamId}
                        onChange={(e) => {
                          setSelectedExamId(e.target.value);
                          setBankFeedback(null);
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900"
                      >
                        {exams.map((ex) => (
                          <option key={ex.id} value={ex.id}>
                            {ex.subject} — {ex.gradeLevel}
                          </option>
                        ))}
                      </select>

                      <div className="inline-flex rounded-lg bg-slate-100 p-1 gap-1">
                        <button
                          type="button"
                          onClick={() => setBankSubView('list')}
                          className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                            bankSubView === 'list'
                              ? 'bg-white text-[#1a365d] shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Editor &amp; Daftar Soal ({questions.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setBankSubView('package_builder')}
                          className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                            bankSubView === 'package_builder'
                              ? 'bg-white text-[#1a365d] shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Susun Paket dari Bank Soal ({compiledPackageQuestions.length} aktif)
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 mr-1 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={includeAnswerKeyInExport}
                          onChange={(e) => setIncludeAnswerKeyInExport(e.target.checked)}
                        />
                        <span>Sertakan Kunci</span>
                      </label>

                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={
                          !selectedExam ||
                          compiledPackageQuestions.length === 0 ||
                          exportingFormat !== null
                        }
                        onClick={async () => {
                          if (!selectedExam) return;
                          setExportingFormat('docx');
                          setBankFeedback(null);
                          try {
                            await exportExamToDocx({
                              exam: selectedExam,
                              questions: compiledPackageQuestions,
                              narratives: compiledPackageNarratives,
                              includeAnswerKey: includeAnswerKeyInExport,
                            });
                            setBankFeedback(
                              `Berhasil mengekspor ${compiledPackageQuestions.length} soal ke format Word (.docx).`
                            );
                          } catch (err) {
                            setBankFeedback(
                              err instanceof Error ? err.message : 'Gagal mengekspor dokumen DOCX.'
                            );
                          } finally {
                            setExportingFormat(null);
                          }
                        }}
                      >
                        <FileText className="h-3.5 w-3.5 text-[#1e4e8c]" />
                        <span>{exportingFormat === 'docx' ? 'Menyusun...' : 'Ekspor DOCX'}</span>
                      </Button>

                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={
                          !selectedExam ||
                          compiledPackageQuestions.length === 0 ||
                          exportingFormat !== null
                        }
                        onClick={async () => {
                          if (!selectedExam) return;
                          setExportingFormat('pdf');
                          setBankFeedback(null);
                          try {
                            await exportExamToPdf({
                              exam: selectedExam,
                              questions: compiledPackageQuestions,
                              narratives: compiledPackageNarratives,
                              includeAnswerKey: includeAnswerKeyInExport,
                            });
                            setBankFeedback(
                              `Berhasil mengekspor ${compiledPackageQuestions.length} soal ke format PDF (.pdf).`
                            );
                          } catch (err) {
                            setBankFeedback(
                              err instanceof Error ? err.message : 'Gagal mengekspor dokumen PDF.'
                            );
                          } finally {
                            setExportingFormat(null);
                          }
                        }}
                      >
                        <FileDown className="h-3.5 w-3.5 text-red-700" />
                        <span>{exportingFormat === 'pdf' ? 'Menyusun...' : 'Ekspor PDF'}</span>
                      </Button>

                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!selectedExamId}
                        onClick={() => {
                          setBankFeedback(null);
                          setDocxImportModalOpen(true);
                        }}
                      >
                        <Upload className="h-3.5 w-3.5 text-[#1e4e8c]" />
                        <span>Impor Word (.docx)</span>
                      </Button>

                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!selectedExamId}
                        onClick={() => {
                          setBankFeedback(null);
                          setQuizImportModalOpen(true);
                        }}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>Impor Quiz Generator</span>
                      </Button>

                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!selectedExamId}
                        onClick={() => {
                          setEditingNarrative(null);
                          setNarrativeModalOpen(true);
                        }}
                      >
                        <FileText className="h-3.5 w-3.5 text-[#1e4e8c]" />
                        <span>Buat Wacana</span>
                      </Button>

                      <Button
                        variant="primary"
                        size="sm"
                        disabled={!selectedExamId}
                        onClick={() => {
                          setEditingQuestion(null);
                          setQuestionModalOpen(true);
                        }}
                      >
                        <Plus className="h-4 w-4" />
                        <span>Tambah Soal Baru</span>
                      </Button>
                    </div>
                  </div>

                  {bankFeedback && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-medium text-[#1a365d]">
                      {bankFeedback}
                    </div>
                  )}

                  {bankSubView === 'package_builder' && selectedExam ? (
                    <QuestionBankBuilder
                      selectedExam={selectedExam}
                      exams={exams}
                      allQuestions={allBankQuestions}
                      allNarratives={allBankNarratives}
                      onSavePackageOrder={async (selectedIds) => {
                        await updateExamSelectedQuestions(selectedExam.id, selectedIds);
                        await loadExamsAndStudents();
                      }}
                    />
                  ) : (
                    <>

                  {narratives.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <h3 className="text-xs font-bold text-slate-700">
                          Wacana / Stimulus Tertaut ({narratives.length})
                        </h3>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNarrative(null);
                            setNarrativeModalOpen(true);
                          }}
                          className="text-xs font-semibold text-[#1e4e8c] hover:underline cursor-pointer"
                        >
                          + Tambah Wacana
                        </button>
                      </div>
                      <div className="divide-y divide-slate-200">
                        {narratives.map((n) => {
                          const features: string[] = [];
                          if (n.imageUrl || /!\[[^\]]*\]\([^)]+\)/.test(n.content)) features.push('Gambar');
                          if (n.videoUrl || /\[\[video\|/i.test(n.content)) features.push('Video');
                          if (/```chart\s*\n/.test(n.content)) features.push('Grafik');
                          if (/^\|.+\|\s*$/m.test(n.content)) features.push('Tabel');
                          return (
                            <div
                              key={n.id}
                              className="py-2.5 flex items-center justify-between gap-3 text-sm"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-slate-800 truncate">{n.title}</div>
                                {features.length > 0 && (
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    Memuat: {features.join(' · ')}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingNarrative(n);
                                    setNarrativeModalOpen(true);
                                  }}
                                  className="text-xs font-semibold text-[#1e4e8c] hover:underline cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await deleteNarrative(n.id, selectedExamId);
                                    await loadBankForSelectedExam(selectedExamId);
                                  }}
                                  className="text-xs text-red-600 hover:underline cursor-pointer"
                                >
                                  Hapus
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="space-y-3">
                    {questions.length === 0 ? (
                      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                        Belum ada butir soal pada ujian ini.
                      </div>
                    ) : (
                      questions.map((q, idx) => (
                        <div
                          key={q.id}
                          className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                            <div className="text-xs font-semibold text-slate-600">
                              <span className="font-mono-tabular font-bold text-[#1a365d]">
                                No. {idx + 1}
                              </span>{' '}
                              · {QUESTION_TYPE_LABELS[q.type]} · Bobot {q.weight}
                              {q.narrativeId && ' · Tertaut Wacana'}
                            </div>
                            <div className="flex items-center gap-2">
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setEditingQuestion(q);
                                  setQuestionModalOpen(true);
                                }}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                Edit
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={async () => {
                                  await deleteQuestion(q.id, selectedExamId);
                                  await loadBankForSelectedExam(selectedExamId);
                                  await loadExamsAndStudents();
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-red-600" />
                              </Button>
                            </div>
                          </div>

                          <div className="text-sm text-slate-900">
                            <MathRenderer content={q.prompt} />
                          </div>

                          {(q.type === 'pg' || q.type === 'pg_kompleks' || q.type === 'true_false') &&
                            q.options.length > 0 && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                {q.options.map((opt, oIdx) => {
                                  const correct = q.correctOptionIds.includes(opt.id);
                                  return (
                                    <div
                                      key={opt.id}
                                      className={`rounded-lg border px-3 py-2 text-xs ${
                                        correct
                                          ? 'border-emerald-300 bg-emerald-50 text-emerald-950 font-semibold'
                                          : 'border-slate-200 bg-slate-50 text-slate-700'
                                      }`}
                                    >
                                      {q.type !== 'true_false' && (
                                        <span className="font-mono-tabular mr-1.5">
                                          {String.fromCharCode(65 + oIdx)}.
                                        </span>
                                      )}
                                      <MathRenderer content={opt.text} className="inline" />
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                          {q.type === 'matching' && q.matchingPairs && q.matchingPairs.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                              {q.matchingPairs.map((pair, pIdx) => (
                                <div
                                  key={pair.id}
                                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 flex items-center justify-between gap-2"
                                >
                                  <span>
                                    <span className="font-mono-tabular font-semibold mr-1">
                                      {pIdx + 1}.
                                    </span>
                                    <MathRenderer content={pair.left} className="inline" />
                                  </span>
                                  <span className="text-slate-400">↔</span>
                                  <span className="font-semibold text-emerald-800">
                                    <MathRenderer content={pair.right} className="inline" />
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          {q.type === 'ordering' && q.options.length > 0 && (
                            <div className="space-y-1.5 pt-1">
                              {q.options.map((opt, oIdx) => (
                                <div
                                  key={opt.id}
                                  className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs text-slate-800 flex items-center gap-2"
                                >
                                  <span className="font-mono-tabular font-bold text-emerald-800">
                                    Urutan {oIdx + 1}:
                                  </span>
                                  <MathRenderer content={opt.text} className="inline" />
                                </div>
                              ))}
                            </div>
                          )}

                          {(q.type === 'fill_in_blank' ||
                            q.type === 'esai' ||
                            q.type === 'esai_uraian') &&
                            q.essayKeywords.length > 0 && (
                              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-950">
                                <span className="font-semibold">
                                  {q.type === 'fill_in_blank'
                                    ? 'Kunci Isian Rumpang:'
                                    : q.type === 'esai_uraian'
                                    ? 'Pedoman Penskoran Guru:'
                                    : 'Kata Kunci Penilaian:'}
                                </span>{' '}
                                {q.essayKeywords
                                  .map((k, kIdx) =>
                                    q.type === 'fill_in_blank' ? `[#${kIdx + 1}] ${k}` : k
                                  )
                                  .join(' · ')}
                              </div>
                            )}

                          {q.type === 'esai_uraian' && q.essayKeywords.length === 0 && (
                            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-[#1a365d]">
                              Penilaian manual oleh guru (Maksimal {q.weight} poin).
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                    </>
                  )}
                </div>
              )}

              {/* TAB 4: STUDENTS */}
              {activeTab === 'students' && (() => {
                const q = studentSearch.trim().toLowerCase();
                const filteredStudents = q
                  ? students.filter(
                      (st) =>
                        st.nisn.toLowerCase().includes(q) ||
                        st.name.toLowerCase().includes(q) ||
                        st.gradeLevel.toLowerCase().includes(q) ||
                        st.className.toLowerCase().includes(q)
                    )
                  : students;

                return (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
                      <div>
                        <h2 className="text-base font-bold text-slate-900">
                          Daftar Peserta Ujian ({students.length})
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Input peserta satuan atau unggah massal melalui file Excel (.xlsx / .csv).
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={downloadStudentSpreadsheetTemplate}
                        >
                          <Download className="h-3.5 w-3.5 text-[#1e4e8c]" />
                          <span>Unduh Format Excel</span>
                        </Button>

                        {students.length > 0 && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => exportStudentsRosterExcel(students)}
                          >
                            <FileDown className="h-3.5 w-3.5 text-emerald-700" />
                            <span>Ekspor Daftar</span>
                          </Button>
                        )}

                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setStudentFeedback(null);
                            setStudentExcelModalOpen(true);
                          }}
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5 text-[#1e4e8c]" />
                          <span>Impor Excel Peserta</span>
                        </Button>

                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            setStudentFeedback(null);
                            setStudentModalOpen(true);
                          }}
                        >
                          <Plus className="h-4 w-4" />
                          <span>Tambah Peserta</span>
                        </Button>
                      </div>
                    </div>

                    {studentFeedback && (
                      <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-medium text-[#1a365d]">
                        {studentFeedback}
                      </div>
                    )}

                    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                      <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="relative w-full sm:w-72">
                          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={studentSearch}
                            onChange={(e) => setStudentSearch(e.target.value)}
                            placeholder="Cari NISN, nama, atau kelas..."
                            className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                        <span className="text-xs text-slate-500 font-medium">
                          Menampilkan {filteredStudents.length} dari {students.length} peserta
                        </span>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                            <tr>
                              <th className="px-4 py-3">NISN</th>
                              <th className="px-4 py-3">Nama Lengkap</th>
                              <th className="px-4 py-3">Jenjang</th>
                              <th className="px-4 py-3">Kelas</th>
                              <th className="px-4 py-3 text-right">Aksi</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {filteredStudents.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                                  {students.length === 0
                                    ? 'Belum ada data peserta terdaftar. Klik "Impor Excel Peserta" atau "Tambah Peserta".'
                                    : 'Tidak ada peserta yang cocok dengan kata kunci pencarian.'}
                                </td>
                              </tr>
                            ) : (
                              filteredStudents.map((st) => (
                                <tr key={st.nisn} className="hover:bg-slate-50">
                                  <td className="px-4 py-3 font-mono-tabular font-semibold text-slate-900">
                                    {st.nisn}
                                  </td>
                                  <td className="px-4 py-3 text-slate-900">{st.name}</td>
                                  <td className="px-4 py-3 text-slate-700">{st.gradeLevel}</td>
                                  <td className="px-4 py-3 text-slate-700">{st.className}</td>
                                  <td className="px-4 py-3 text-right">
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      onClick={async () => {
                                        await deleteStudent(st.nisn);
                                        await loadExamsAndStudents();
                                      }}
                                    >
                                      <Trash2 className="h-3.5 w-3.5 text-red-600" />
                                    </Button>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* TAB 5: ITEM ANALYSIS & EXCEL */}
              {activeTab === 'analysis' && (
                <div className="space-y-6">
                  <ExcelImporter
                    selectedExam={selectedExam}
                    questions={questions}
                    sessions={sessions}
                    itemAnalysis={itemAnalysis}
                    onImportStudents={async (rows) => {
                      await saveStudentsBulk(rows);
                      await loadExamsAndStudents();
                    }}
                    onImportQuestions={async (rows) => {
                      await saveQuestionsBulk(rows, selectedExamId);
                      await loadBankForSelectedExam(selectedExamId);
                      await loadExamsAndStudents();
                    }}
                  />

                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                      <h3 className="text-sm font-bold text-slate-900">
                        Analisis Butir Soal ({selectedExam?.subject || 'Pilih Ujian'})
                      </h3>
                      <select
                        value={selectedExamId}
                        onChange={(e) => setSelectedExamId(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
                      >
                        {exams.map((ex) => (
                          <option key={ex.id} value={ex.id}>
                            {ex.subject} ({ex.gradeLevel})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                          <tr>
                            <th className="px-4 py-3">No</th>
                            <th className="px-4 py-3">Tipe</th>
                            <th className="px-4 py-3">Cuplikan Butir Soal</th>
                            <th className="px-4 py-3 text-right">Penjawab</th>
                            <th className="px-4 py-3 text-right">Benar</th>
                            <th className="px-4 py-3 text-right">Akurasi</th>
                            <th className="px-4 py-3">Kesukaran</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {itemAnalysis.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                                Belum ada soal pada ujian terpilih.
                              </td>
                            </tr>
                          ) : (
                            itemAnalysis.map((row) => (
                              <tr key={row.questionId} className="hover:bg-slate-50">
                                <td className="px-4 py-3 font-mono-tabular font-semibold">
                                  {row.orderIndex}
                                </td>
                                <td className="px-4 py-3 text-xs font-semibold text-slate-600">
                                  {QUESTION_TYPE_LABELS[row.type]}
                                </td>
                                <td className="px-4 py-3 text-slate-800 max-w-sm truncate">
                                  {row.promptSnippet}
                                </td>
                                <td className="px-4 py-3 text-right font-mono-tabular">
                                  {row.totalAttempts}
                                </td>
                                <td className="px-4 py-3 text-right font-mono-tabular">
                                  {row.correctCount}
                                </td>
                                <td className="px-4 py-3 text-right font-mono-tabular font-bold">
                                  {row.accuracyPercent}%
                                </td>
                                <td className="px-4 py-3 text-xs font-semibold">
                                  {row.difficultyLabel}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 6: SUPABASE API SETTINGS */}
              {activeTab === 'database' && (
                <SupabaseSettingsPanel
                  onConfigApplied={async () => {
                    setDbRevision((r) => r + 1);
                    await loadExamsAndStudents();
                  }}
                />
              )}

              {/* TAB 7: CHANGE ADMIN PASSWORD */}
              {activeTab === 'security' && (
                <AdminPasswordPanel
                  recoveredViaGoogle={recoveredViaGoogle}
                  onPasswordUpdated={onClearGoogleRecovery}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Exam Create/Edit Modal */}
      <Modal
        open={examModalOpen}
        title={editingExam ? 'Edit Jadwal & Token Ujian' : 'Buat Jadwal Ujian Baru'}
        onClose={() => setExamModalOpen(false)}
      >
        <form onSubmit={handleSaveExam} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Judul Ujian</label>
            <input
              type="text"
              required
              value={examForm.title}
              onChange={(e) => setExamForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Contoh: Penilaian Akhir Semester Genap"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mata Pelajaran
              </label>
              <input
                type="text"
                required
                value={examForm.subject}
                onChange={(e) => setExamForm((f) => ({ ...f, subject: e.target.value }))}
                placeholder="Matematika"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Jenjang / Kelas
              </label>
              <input
                type="text"
                required
                value={examForm.gradeLevel}
                onChange={(e) => setExamForm((f) => ({ ...f, gradeLevel: e.target.value }))}
                placeholder="XII IPA"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Durasi (Menit)
              </label>
              <input
                type="number"
                min={5}
                max={360}
                required
                value={examForm.durationMinutes}
                onChange={(e) =>
                  setExamForm((f) => ({ ...f, durationMinutes: Number(e.target.value) || 60 }))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nilai KKM (0–100)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                required
                value={examForm.kkm}
                onChange={(e) =>
                  setExamForm((f) => ({ ...f, kkm: Number(e.target.value) || 75 }))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Token Ujian
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={examForm.token}
                  onChange={(e) =>
                    setExamForm((f) => ({ ...f, token: e.target.value.toUpperCase() }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular uppercase"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setExamForm((f) => ({ ...f, token: generateRandomToken() }))
                  }
                  title="Acak Token Baru"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <RefreshCw className="h-3 w-3" />
                </Button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-1 text-sm">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={examForm.tokenEnabled}
                onChange={(e) =>
                  setExamForm((f) => ({ ...f, tokenEnabled: e.target.checked }))
                }
              />
              <span>Wajibkan Token Ujian</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={examForm.isActive}
                onChange={(e) =>
                  setExamForm((f) => ({ ...f, isActive: e.target.checked }))
                }
              />
              <span>Aktifkan untuk Siswa</span>
            </label>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="secondary" onClick={() => setExamModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" variant="primary">
              Simpan Jadwal
            </Button>
          </div>
        </form>
      </Modal>

      {/* Question Editor Modal */}
      <Modal
        open={questionModalOpen}
        title={editingQuestion ? 'Edit Butir Soal' : 'Tambah Butir Soal'}
        maxWidthClass="max-w-4xl"
        onClose={() => setQuestionModalOpen(false)}
      >
        {selectedExamId && (
          <QuestionEditor
            examId={selectedExamId}
            narratives={narratives}
            initialQuestion={editingQuestion}
            nextOrderIndex={questions.length + 1}
            onSaveNarrative={async (nar) => {
              await saveNarrative(nar);
              await loadBankForSelectedExam(selectedExamId);
            }}
            onSaveQuestion={async (q) => {
              await saveQuestion(q);
              setQuestionModalOpen(false);
              await loadBankForSelectedExam(selectedExamId);
              await loadExamsAndStudents();
            }}
            onCancel={() => setQuestionModalOpen(false)}
          />
        )}
      </Modal>

      {/* Narrative / Wacana Editor Modal */}
      <Modal
        open={narrativeModalOpen}
        title={editingNarrative ? 'Edit Wacana / Stimulus' : 'Buat Wacana / Stimulus Baru'}
        maxWidthClass="max-w-4xl"
        onClose={() => setNarrativeModalOpen(false)}
      >
        {selectedExamId && (
          <NarrativeEditor
            examId={selectedExamId}
            initialNarrative={editingNarrative}
            onSave={async (nar) => {
              await saveNarrative(nar);
              setNarrativeModalOpen(false);
              await loadBankForSelectedExam(selectedExamId);
              setBankFeedback(`Wacana "${nar.title}" berhasil disimpan.`);
            }}
            onCancel={() => setNarrativeModalOpen(false)}
          />
        )}
      </Modal>

      {/* Add Student Modal */}
      <Modal
        open={studentModalOpen}
        title="Tambah Peserta Ujian"
        onClose={() => setStudentModalOpen(false)}
      >
        <form onSubmit={handleSaveStudent} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">NISN</label>
            <input
              type="text"
              required
              value={studentForm.nisn}
              onChange={(e) => setStudentForm((f) => ({ ...f, nisn: e.target.value }))}
              placeholder="0081234561"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap</label>
            <input
              type="text"
              required
              value={studentForm.name}
              onChange={(e) => setStudentForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Aulia Rahmawati"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Jenjang</label>
              <input
                type="text"
                required
                value={studentForm.gradeLevel}
                onChange={(e) =>
                  setStudentForm((f) => ({ ...f, gradeLevel: e.target.value }))
                }
                placeholder="XII IPA"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kelas</label>
              <input
                type="text"
                required
                value={studentForm.className}
                onChange={(e) =>
                  setStudentForm((f) => ({ ...f, className: e.target.value }))
                }
                placeholder="XII IPA 1"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Password Login Peserta
            </label>
            <input
              type="text"
              required
              value={studentForm.password}
              onChange={(e) => setStudentForm((f) => ({ ...f, password: e.target.value }))}
              placeholder="Minimal 4 karakter"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setStudentModalOpen(false)}
            >
              Batal
            </Button>
            <Button type="submit" variant="primary">
              Simpan Peserta
            </Button>
          </div>
        </form>
      </Modal>

      {/* Student Excel Import Modal */}
      <StudentExcelImportModal
        open={studentExcelModalOpen}
        existingNisns={students.map((s) => s.nisn)}
        onClose={() => setStudentExcelModalOpen(false)}
        onImport={async (rows, onProgress) => {
          const { importedCount } = await saveStudentsBulk(rows, onProgress);
          await loadExamsAndStudents();
          setStudentFeedback(
            `Berhasil mengimpor ${importedCount} data peserta dari file spreadsheet.`
          );
        }}
      />

      {/* Word DOCX Import Modal */}
      {selectedExam && (
        <DocxImportModal
          open={docxImportModalOpen}
          examId={selectedExam.id}
          examTitle={`${selectedExam.subject} — ${selectedExam.gradeLevel}`}
          nextOrderIndex={questions.length + 1}
          onClose={() => setDocxImportModalOpen(false)}
          onImport={async ({ narratives: importedNarratives, questions: importedQuestions }) => {
            if (importedNarratives.length > 0) {
              await saveNarrativesBulk(
                importedNarratives,
                selectedExam.id,
                importedQuestions.length > 0
              );
            }
            if (importedQuestions.length > 0) {
              await saveQuestionsBulk(importedQuestions, selectedExam.id);
            }
            await loadBankForSelectedExam(selectedExam.id);
            await loadExamsAndStudents();
            setBankFeedback(
              `Berhasil mengimpor ${importedNarratives.length} wacana dan ${importedQuestions.length} soal dari dokumen Word (.docx).`
            );
          }}
        />
      )}

      {/* Quiz Generator Import Modal */}
      {selectedExam && (
        <QuizGeneratorImportModal
          open={quizImportModalOpen}
          examId={selectedExam.id}
          examTitle={`${selectedExam.subject} — ${selectedExam.gradeLevel}`}
          nextOrderIndex={questions.length + 1}
          onClose={() => setQuizImportModalOpen(false)}
          onImport={async (imported) => {
            await saveQuestionsBulk(imported, selectedExam.id);
            await loadBankForSelectedExam(selectedExam.id);
            await loadExamsAndStudents();
            setBankFeedback(
              `Berhasil mengimpor ${imported.length} soal dari Quiz Generator ke ujian ${selectedExam.subject}.`
            );
          }}
        />
      )}
      {/* Essay Grading Modal */}
      <EssayGradingModal
        open={Boolean(gradingSession)}
        session={gradingSession}
        exam={gradingExam}
        questions={gradingQuestions}
        onClose={() => setGradingSession(null)}
        onSaved={async () => {
          await loadExamsAndStudents();
        }}
      />
    </div>
  );
};
