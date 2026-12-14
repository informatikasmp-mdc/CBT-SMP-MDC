import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileText,
  GraduationCap,
  KeyRound,
  Lock,
  Printer,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { Modal } from '../components/common/Modal';
import { loadLocalExamCache, saveLocalExamCache } from '../hooks/useExamSync';
import {
  hasConfiguredAdminPassword,
  saveInitialAdminPassword,
  verifyAdminPassword,
} from '../lib/adminAuth';
import { fisherYatesShuffle } from '../lib/crypto';
import { formatExamTextForDocument } from '../lib/examExporter';
import {
  exportStudentResultToPdf,
  formatAnswerKeyReadable,
  formatStudentAnswerReadable,
} from '../lib/studentResultPdf';
import {
  authenticateStudentAndVerifyToken,
  fetchExamPackageSingleQuery,
  fetchStudentExamResultForReview,
  getOrCreateExamSession,
  listActiveExams,
} from '../lib/supabase';
import {
  Exam,
  ExamAnswerKey,
  ExamPackage,
  ExamSession,
  LocalExamCache,
  PackageQuestion,
  QUESTION_TYPE_LABELS,
} from '../types/database';

type LoginTab = 'student' | 'admin';
type StudentSubMode = 'exam' | 'result';

interface LoginPageProps {
  onEnterExam: (payload: {
    cache: LocalExamCache;
    initialStrikes: number;
    initiallyLocked: boolean;
    examTitle: string;
    subject: string;
  }) => void;
  onEnterAdmin: (initialTab?: 'monitor' | 'security') => void;
  onAdminGoogleRecovery: () => Promise<void>;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  onEnterExam,
  onEnterAdmin,
  onAdminGoogleRecovery,
}) => {
  const [activeTab, setActiveTab] = useState<LoginTab>('student');
  const [studentSubMode, setStudentSubMode] = useState<StudentSubMode>('exam');
  const [crestFailed, setCrestFailed] = useState(false);

  // Student Exam Login State
  const [exams, setExams] = useState<Exam[]>([]);
  const [loadingExams, setLoadingExams] = useState(true);
  const [selectedGrade, setSelectedGrade] = useState<string>('');
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [nisn, setNisn] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [submittingStudent, setSubmittingStudent] = useState(false);
  const [studentError, setStudentError] = useState<string | null>(null);
  const [studentNotice, setStudentNotice] = useState<string | null>(null);

  // Student Result Review Modal State
  const [resultModalOpen, setResultModalOpen] = useState(false);
  const [exportingResultPdf, setExportingResultPdf] = useState(false);
  const [resultBundle, setResultBundle] = useState<{
    exam: Exam;
    session: ExamSession;
    pkg: ExamPackage | null;
    answerKey: ExamAnswerKey | null;
  } | null>(null);

  // Admin Password Login / First-Run Setup State
  const [checkingAdminConfig, setCheckingAdminConfig] = useState(false);
  const [hasAdminPassword, setHasAdminPassword] = useState<boolean | null>(null);
  const [adminPassword, setAdminPassword] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [submittingAdmin, setSubmittingAdmin] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoadingExams(true);
      setStudentError(null);
      try {
        const active = await listActiveExams();
        if (!mounted) return;
        setExams(active);
        if (active.length > 0) {
          setSelectedGrade((prev) => prev || active[0].gradeLevel);
          setSelectedExamId((prev) => prev || active[0].id);
        }
      } catch (err) {
        if (mounted) {
          setStudentError(
            err instanceof Error ? err.message : 'Gagal memuat daftar ujian aktif.'
          );
        }
      } finally {
        if (mounted) setLoadingExams(false);
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (activeTab !== 'admin' || hasAdminPassword !== null) return;
    let mounted = true;
    const check = async () => {
      setCheckingAdminConfig(true);
      try {
        const configured = await hasConfiguredAdminPassword();
        if (mounted) setHasAdminPassword(configured);
      } catch {
        if (mounted) setHasAdminPassword(false);
      } finally {
        if (mounted) setCheckingAdminConfig(false);
      }
    };
    void check();
    return () => {
      mounted = false;
    };
  }, [activeTab, hasAdminPassword]);

  const gradeLevels = useMemo(() => {
    return Array.from(new Set(exams.map((e) => e.gradeLevel)));
  }, [exams]);

  const filteredExams = useMemo(() => {
    if (!selectedGrade) return exams;
    return exams.filter((e) => e.gradeLevel === selectedGrade);
  }, [exams, selectedGrade]);

  useEffect(() => {
    if (filteredExams.length > 0 && !filteredExams.some((e) => e.id === selectedExamId)) {
      setSelectedExamId(filteredExams[0].id);
    }
  }, [filteredExams, selectedExamId]);

  const activeExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || null,
    [exams, selectedExamId]
  );

  const handleStudentLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setStudentError(null);
    setStudentNotice(null);

    if (!activeExam) {
      setStudentError('Pilih mata pelajaran ujian yang aktif terlebih dahulu.');
      return;
    }

    if (studentSubMode === 'result') {
      setSubmittingStudent(true);
      try {
        const res = await fetchStudentExamResultForReview({
          nisn,
          password,
          examId: activeExam.id,
        });
        if (!res.session) {
          setStudentNotice('Anda belum tercatat mengikuti ujian pada mata pelajaran ini.');
          return;
        }
        if (res.session.status !== 'finished') {
          setStudentNotice(
            'Sesi ujian Anda belum berstatus selesai. Selesaikan ujian terlebih dahulu sebelum melihat hasil.'
          );
          return;
        }
        if (res.session.gradingStatus !== 'graded') {
          setStudentNotice(
            'Jawaban ujian Anda sudah diterima, namun hasil belum dirilis karena guru sedang menilai bagian esai.'
          );
          return;
        }
        setResultBundle({
          exam: res.exam,
          session: res.session,
          pkg: res.pkg,
          answerKey: res.answerKey,
        });
        setResultModalOpen(true);
      } catch (err) {
        setStudentError(
          err instanceof Error ? err.message : 'Gagal mengambil hasil ujian peserta.'
        );
      } finally {
        setSubmittingStudent(false);
      }
      return;
    }

    setSubmittingStudent(true);
    try {
      const student = await authenticateStudentAndVerifyToken({
        nisn,
        password,
        examId: activeExam.id,
        token,
        tokenEnabled: activeExam.tokenEnabled,
      });

      // Single-Fetch Payload: 1 query for entire exam package
      const pkg = await fetchExamPackageSingleQuery(activeExam.id);
      if (!pkg.questions || pkg.questions.length === 0) {
        throw new Error('Ujian ini belum memiliki soal aktif. Hubungi Proktor.');
      }

      const sessionId = `${activeExam.id}__${student.nisn}`;
      const existingLocal = loadLocalExamCache(sessionId);

      // Fisher-Yates shuffle question order AND option order per student (preserve Benar/Salah order)
      const shuffledQuestions = existingLocal?.shuffledQuestions?.length
        ? existingLocal.shuffledQuestions
        : fisherYatesShuffle(pkg.questions).map((q) => ({
            ...q,
            options:
              q.type === 'true_false'
                ? q.options
                : q.options.length > 0
                ? fisherYatesShuffle(q.options)
                : [],
          }));

      const questionOrder = shuffledQuestions.map((q) => q.id);

      const session = await getOrCreateExamSession({
        exam: activeExam,
        student,
        questionOrder,
        totalQuestions: shuffledQuestions.length,
      });

      const narrativesMap: LocalExamCache['narrativesMap'] = {};
      for (const n of pkg.narratives || []) {
        narrativesMap[n.id] = n;
      }

      const startedAtMs =
        existingLocal?.startedAtMs ||
        (session.startedAt &&
        typeof (session.startedAt as { toMillis?: () => number }).toMillis === 'function'
          ? (session.startedAt as { toMillis: () => number }).toMillis()
          : Date.now());

      const cache: LocalExamCache = {
        sessionId,
        examId: activeExam.id,
        nisn: student.nisn,
        studentName: student.name,
        className: student.className,
        gradeLevel: student.gradeLevel,
        startedAtMs,
        durationMinutes: pkg.durationMinutes,
        shuffledQuestions,
        narrativesMap,
        answers:
          existingLocal &&
          Object.keys(existingLocal.answers).length >= Object.keys(session.answers || {}).length
            ? existingLocal.answers
            : session.answers || {},
        flaggedQuestions:
          existingLocal?.flaggedQuestions?.length
            ? existingLocal.flaggedQuestions
            : session.flaggedQuestions || [],
        currentIndex: existingLocal?.currentIndex || 0,
      };

      saveLocalExamCache(cache);

      // Request fullscreen on user gesture before entering exam view
      try {
        if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Handled cleanly inside ExamPage AntiCheatGuard banner
      }

      onEnterExam({
        cache,
        initialStrikes: session.violationCount || 0,
        initiallyLocked: session.status === 'locked_violation',
        examTitle: activeExam.title,
        subject: activeExam.subject,
      });
    } catch (err) {
      setStudentError(err instanceof Error ? err.message : 'Gagal masuk ke ruang ujian.');
    } finally {
      setSubmittingStudent(false);
    }
  };

  const handleAdminSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    if (setupPassword.trim().length < 6) {
      setAdminError('Password Admin minimal 6 karakter.');
      return;
    }
    if (setupPassword.trim() !== setupConfirmPassword.trim()) {
      setAdminError('Konfirmasi password tidak cocok.');
      return;
    }

    setSubmittingAdmin(true);
    try {
      await saveInitialAdminPassword(setupPassword);
      setHasAdminPassword(true);
      setSetupPassword('');
      setSetupConfirmPassword('');
      onEnterAdmin('monitor');
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Gagal menyimpan password admin.');
    } finally {
      setSubmittingAdmin(false);
    }
  };

  const handleAdminLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    if (!adminPassword.trim()) {
      setAdminError('Masukkan Password Admin terlebih dahulu.');
      return;
    }

    setSubmittingAdmin(true);
    try {
      const ok = await verifyAdminPassword(adminPassword);
      if (!ok) {
        setAdminError('Password Admin salah. Silakan periksa kembali.');
        return;
      }
      setAdminPassword('');
      onEnterAdmin('monitor');
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Gagal memverifikasi password admin.');
    } finally {
      setSubmittingAdmin(false);
    }
  };

  const handleGoogleRecoveryClick = async () => {
    setAdminError(null);
    setSubmittingAdmin(true);
    try {
      await onAdminGoogleRecovery();
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Gagal memverifikasi akun Google Admin.'
      );
    } finally {
      setSubmittingAdmin(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#2b6cb0] to-[#1a365d] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-white shadow-2xl overflow-hidden">
        {/* School Crest Header */}
        <div className="border-b border-slate-200 bg-slate-50/70 px-6 py-5 flex items-center gap-4">
          {!crestFailed ? (
            <img
              src="/assets/aistudio/index_bb99a570.png"
              alt="Logo CBT - MDC"
              referrerPolicy="no-referrer"
              onError={() => setCrestFailed(true)}
              className="h-12 w-auto max-w-[110px] object-contain shrink-0"
            />
          ) : (
            <div className="h-12 w-12 rounded-xl bg-[#1a365d] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="h-6 w-6" />
            </div>
          )}
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-slate-950 tracking-tight truncate">
              CBT - MDC
            </h1>
            <p className="text-xs text-slate-600">
              Asesmen Berbasis Komputer · Sistem Pengawasan Terpadu
            </p>
          </div>
        </div>

        {/* Role Switcher Tabs on Same Dashboard */}
        <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-100/70 p-1.5 gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('student')}
            className={`flex items-center justify-center gap-2 rounded-lg py-2 px-3 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'student'
                ? 'bg-white text-[#1a365d] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GraduationCap className="h-4 w-4" />
            <span>Peserta Ujian</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('admin')}
            className={`flex items-center justify-center gap-2 rounded-lg py-2 px-3 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'admin'
                ? 'bg-white text-[#1a365d] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span>Admin (Guru / Proktor)</span>
          </button>
        </div>

        <div className="p-6 space-y-5">
          {activeTab === 'student' ? (
            <form onSubmit={handleStudentLogin} className="space-y-4">
              {/* Sub-mode Toggle: Mulai Ujian vs Lihat Hasil & Cetak PDF */}
              <div className="grid grid-cols-2 rounded-lg border border-slate-200 bg-slate-100 p-1 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setStudentSubMode('exam');
                    setStudentError(null);
                    setStudentNotice(null);
                  }}
                  className={`rounded-md py-1.5 px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                    studentSubMode === 'exam'
                      ? 'bg-white text-[#1a365d] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Mulai Ujian
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStudentSubMode('result');
                    setStudentError(null);
                    setStudentNotice(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                    studentSubMode === 'result'
                      ? 'bg-white text-[#1a365d] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Lihat Hasil &amp; Cetak PDF</span>
                </button>
              </div>

              {studentError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
                >
                  {studentError}
                </div>
              )}

              {studentNotice && (
                <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
                  <Clock className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>{studentNotice}</span>
                </div>
              )}

              {loadingExams ? (
                <div className="py-8 text-center text-sm text-slate-500">
                  Memuat jadwal ujian aktif...
                </div>
              ) : exams.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-800">
                    Belum ada ujian yang diaktifkan oleh Proktor.
                  </p>
                  <p className="text-xs text-slate-500">
                    Tunggu instruksi dari pengawas ruangan Anda.
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="login-grade"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Jenjang / Kelas
                      </label>
                      <select
                        id="login-grade"
                        value={selectedGrade}
                        onChange={(e) => setSelectedGrade(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-[#1e4e8c] focus:outline-none focus:ring-2 focus:ring-[#2b6cb0]/25"
                      >
                        {gradeLevels.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="login-subject"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Mata Pelajaran
                      </label>
                      <select
                        id="login-subject"
                        value={selectedExamId}
                        onChange={(e) => setSelectedExamId(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-[#1e4e8c] focus:outline-none focus:ring-2 focus:ring-[#2b6cb0]/25"
                      >
                        {filteredExams.map((ex) => (
                          <option key={ex.id} value={ex.id}>
                            {ex.subject} ({ex.durationMinutes} mnt)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="login-nisn"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Username / NISN
                    </label>
                    <input
                      id="login-nisn"
                      type="text"
                      required
                      value={nisn}
                      onChange={(e) => setNisn(e.target.value)}
                      placeholder="Masukkan NISN peserta"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono-tabular text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-[#1e4e8c] focus:outline-none focus:ring-2 focus:ring-[#2b6cb0]/25"
                    />
                  </div>

                  <div
                    className={`grid grid-cols-1 ${
                      studentSubMode === 'exam' ? 'sm:grid-cols-2' : ''
                    } gap-3.5`}
                  >
                    <div>
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Password
                      </label>
                      <input
                        id="login-password"
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Password peserta"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1e4e8c] focus:outline-none focus:ring-2 focus:ring-[#2b6cb0]/25"
                      />
                    </div>

                    {studentSubMode === 'exam' && (
                      <div>
                        <label
                          htmlFor="login-token"
                          className="block text-xs font-semibold text-slate-700 mb-1.5"
                        >
                          Token Ujian
                        </label>
                        <div className="relative">
                          <KeyRound className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            id="login-token"
                            type="text"
                            disabled={!activeExam?.tokenEnabled}
                            required={Boolean(activeExam?.tokenEnabled)}
                            value={activeExam?.tokenEnabled ? token : 'TIDAK PERLU'}
                            onChange={(e) => setToken(e.target.value.toUpperCase())}
                            placeholder="TOKEN"
                            className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2.5 text-sm font-mono-tabular uppercase tracking-wider text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:border-[#1e4e8c] focus:outline-none focus:ring-2 focus:ring-[#2b6cb0]/25"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    disabled={submittingStudent}
                  >
                    <span>
                      {submittingStudent
                        ? studentSubMode === 'result'
                          ? 'Mengambil Hasil Ujian...'
                          : 'Memuat Paket Soal...'
                        : studentSubMode === 'result'
                        ? 'Cek Hasil Ujian & Cetak PDF'
                        : 'Mulai Ujian'}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </>
              )}
            </form>
          ) : checkingAdminConfig || hasAdminPassword === null ? (
            <div className="py-8 text-center text-sm text-slate-500">
              Memeriksa konfigurasi akses admin...
            </div>
          ) : !hasAdminPassword ? (
            <form onSubmit={handleAdminSetupSubmit} className="space-y-4">
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 space-y-1">
                <p className="text-sm font-bold text-[#1a365d]">
                  Buat Password Admin Pertama Kali
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Belum ada password operator tersimpan. Tentukan password baru untuk mengakses
                  Panel Guru &amp; Proktor (dapat diganti kapan saja di dalam dashboard).
                </p>
              </div>

              {adminError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
                >
                  {adminError}
                </div>
              )}

              <div>
                <label
                  htmlFor="admin-setup-pass"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Password Admin Baru (min. 6 karakter)
                </label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="admin-setup-pass"
                    type={showAdminPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    placeholder="Masukkan password admin baru"
                    className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-10 py-2.5 text-sm text-slate-900 focus:border-[#1e4e8c] focus:outline-none focus:ring-2 focus:ring-[#2b6cb0]/25"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPassword((p) => !p)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showAdminPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="admin-setup-confirm"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Konfirmasi Password Baru
                </label>
                <input
                  id="admin-setup-confirm"
                  type={showAdminPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={setupConfirmPassword}
                  onChange={(e) => setSetupConfirmPassword(e.target.value)}
                  placeholder="Ulangi password admin baru"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1e4e8c] focus:outline-none focus:ring-2 focus:ring-[#2b6cb0]/25"
                />
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                disabled={submittingAdmin}
              >
                <span>
                  {submittingAdmin ? 'Menyimpan...' : 'Simpan Password & Masuk Panel Admin'}
                </span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </form>
          ) : (
            <form onSubmit={handleAdminLoginSubmit} className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1">
                <p className="text-sm font-bold text-slate-900">
                  Masuk Panel Guru &amp; Proktor
                </p>
                <p className="text-xs text-slate-600">
                  Masukkan password admin untuk mengelola jadwal ujian, bank soal, data peserta, dan
                  monitor proktor.
                </p>
              </div>

              {adminError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
                >
                  {adminError}
                </div>
              )}

              <div>
                <label
                  htmlFor="admin-login-pass"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Password Admin
                </label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="admin-login-pass"
                    type={showAdminPassword ? 'text' : 'password'}
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Masukkan password admin"
                    className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-10 py-2.5 text-sm text-slate-900 focus:border-[#1e4e8c] focus:outline-none focus:ring-2 focus:ring-[#2b6cb0]/25"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPassword((p) => !p)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showAdminPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                disabled={submittingAdmin}
              >
                <span>{submittingAdmin ? 'Memverifikasi...' : 'Masuk Dashboard Admin'}</span>
                <ArrowRight className="h-4 w-4" />
              </Button>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  disabled={submittingAdmin}
                  onClick={handleGoogleRecoveryClick}
                  className="text-xs font-medium text-slate-500 hover:text-[#1e4e8c] hover:underline cursor-pointer"
                >
                  Lupa password? Masuk dengan Google Admin untuk reset
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Clean Institutional Footer */}
        <div className="border-t border-slate-200 bg-slate-50 px-6 py-3.5 flex items-center justify-between text-xs text-slate-600">
          <span>Standar Asesmen CBT - MDC</span>
        </div>
      </div>

      {/* Modal Hasil Ujian & Cetak PDF Siswa */}
      <Modal
        open={resultModalOpen && Boolean(resultBundle)}
        title="Hasil Ujian & Panduan Belajar"
        maxWidthClass="max-w-3xl"
        onClose={() => setResultModalOpen(false)}
      >
        {resultBundle && (() => {
          const { exam, session, pkg, answerKey } = resultBundle;
          const kkm = exam.kkm ?? pkg?.kkm ?? 75;
          const passed = session.score >= kkm;
          const qById = new Map((pkg?.questions || []).map((q) => [q.id, q]));
          const orderedQuestions: PackageQuestion[] =
            session.questionOrder && session.questionOrder.length > 0
              ? session.questionOrder
                  .map((id) => qById.get(id))
                  .filter((q): q is PackageQuestion => Boolean(q))
              : [...(pkg?.questions || [])].sort((a, b) => a.orderIndex - b.orderIndex);

          return (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="space-y-0.5 text-xs text-slate-600">
                  <p className="text-sm font-bold text-slate-900">{session.studentName}</p>
                  <p>
                    NISN <span className="font-mono-tabular">{session.nisn}</span> · Kelas{' '}
                    {session.className}
                  </p>
                  <p>
                    {exam.title} · <span className="font-medium">{exam.subject}</span>
                  </p>
                </div>

                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <span className="block text-[11px] font-medium text-slate-500">
                      Nilai Akhir (KKM {kkm})
                    </span>
                    <span
                      className={`text-3xl font-bold font-mono-tabular ${
                        passed ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {session.score}
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${
                      passed
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-red-100 text-red-800'
                    }`}
                  >
                    {passed ? (
                      <>
                        <CheckCircle2 className="h-4 w-4" />
                        <span>TUNTAS</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-4 w-4" />
                        <span>DI BAWAH KKM</span>
                      </>
                    )}
                  </span>
                </div>
              </div>

              {!passed && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                  <p className="font-bold mb-0.5">Anjuran Belajar Kembali</p>
                  <p>
                    Nilai Anda ({session.score}) masih berada di bawah KKM ({kkm}). Unduh hasil
                    ujian dalam format PDF di bawah ini untuk mempelajari kembali kunci jawaban dan
                    catatan koreksi dari guru.
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-700">
                  Rincian Jawaban ({orderedQuestions.length} Soal)
                </span>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={exportingResultPdf}
                  onClick={async () => {
                    setExportingResultPdf(true);
                    try {
                      await exportStudentResultToPdf({
                        session,
                        exam,
                        pkg,
                        answerKey,
                      });
                    } finally {
                      setExportingResultPdf(false);
                    }
                  }}
                >
                  <Printer className="h-4 w-4" />
                  <span>
                    {exportingResultPdf ? 'Membuat PDF...' : 'Cetak Hasil Ujian (PDF)'}
                  </span>
                </Button>
              </div>

              <div className="max-h-80 overflow-y-auto cbt-scroll divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                {orderedQuestions.map((q, idx) => {
                  const keyEntry = answerKey?.keys?.[q.id];
                  const studentAns = session.answers?.[q.id];
                  const manualScore = session.manualScores?.[q.id];
                  const manualNote = session.manualNotes?.[q.id];
                  return (
                    <div key={q.id} className="p-3.5 space-y-1.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#1a365d]">
                          No. {idx + 1} · {QUESTION_TYPE_LABELS[q.type]}
                        </span>
                        {typeof manualScore === 'number' && (
                          <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-[#1e4e8c] font-mono-tabular">
                            Skor Guru: {manualScore}/{q.weight}
                          </span>
                        )}
                      </div>
                      <p className="text-slate-900">
                        {formatExamTextForDocument(q.prompt)}
                      </p>
                      <p className="text-slate-700">
                        <span className="font-semibold">Jawaban Anda:</span>{' '}
                        {formatStudentAnswerReadable(q, studentAns, keyEntry)}
                      </p>
                      {keyEntry && (
                        <p className="text-[#1e4e8c]">
                          <span className="font-semibold">Kunci / Pedoman:</span>{' '}
                          {formatAnswerKeyReadable(q, keyEntry)}
                        </p>
                      )}
                      {manualNote && (
                        <p className="text-amber-800">
                          <span className="font-semibold">Catatan Guru:</span> {manualNote}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
};
