import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  Unlock,
} from 'lucide-react';
import { Exam, ExamSession, ViolationLog } from '../../types/database';
import { Button } from '../common/Button';

interface LiveMonitorTableProps {
  sessions: ExamSession[];
  violationLogs: ViolationLog[];
  exams?: Exam[];
  onResetLogin: (sessionId: string) => Promise<void>;
  onUnlockViolation: (sessionId: string) => Promise<void>;
  onGradeSession?: (session: ExamSession) => void;
}

type StatusFilter =
  | 'all'
  | 'in_progress'
  | 'warning'
  | 'locked'
  | 'pending_grading'
  | 'finished';

export const LiveMonitorTable: React.FC<LiveMonitorTableProps> = ({
  sessions,
  violationLogs,
  exams = [],
  onResetLogin,
  onUnlockViolation,
  onGradeSession,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const kkmByExamId = useMemo(
    () => new Map(exams.map((ex) => [ex.id, ex.kkm ?? 75])),
    [exams]
  );

  const filteredSessions = useMemo(() => {
    return sessions
      .filter((s) => {
        if (statusFilter === 'in_progress') return s.status === 'in_progress';
        if (statusFilter === 'warning') return s.status === 'violation_warning';
        if (statusFilter === 'locked') return s.status === 'locked_violation';
        if (statusFilter === 'pending_grading') {
          return s.status === 'finished' && s.gradingStatus !== 'graded';
        }
        if (statusFilter === 'finished') return s.status === 'finished';
        return true;
      })
      .filter((s) => {
        if (!search.trim()) return true;
        const q = search.toLowerCase();
        return (
          s.studentName.toLowerCase().includes(q) ||
          s.nisn.toLowerCase().includes(q) ||
          s.className.toLowerCase().includes(q) ||
          s.subject.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // Surface locked & warning sessions first so proctor sees issues immediately
        const priority = (st: ExamSession['status']) =>
          st === 'locked_violation' ? 0 : st === 'violation_warning' ? 1 : st === 'in_progress' ? 2 : 3;
        return priority(a.status) - priority(b.status);
      });
  }, [sessions, statusFilter, search]);

  const counts = useMemo(() => {
    return {
      all: sessions.length,
      in_progress: sessions.filter((s) => s.status === 'in_progress').length,
      warning: sessions.filter((s) => s.status === 'violation_warning').length,
      locked: sessions.filter((s) => s.status === 'locked_violation').length,
      pendingGrading: sessions.filter(
        (s) => s.status === 'finished' && s.gradingStatus !== 'graded'
      ).length,
      finished: sessions.filter((s) => s.status === 'finished').length,
    };
  }, [sessions]);

  const handleAction = async (id: string, fn: (sid: string) => Promise<void>) => {
    setBusyId(id);
    try {
      await fn(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Filter & Search Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {[
            { id: 'all' as const, label: `Semua (${counts.all})` },
            { id: 'in_progress' as const, label: `Mengerjakan (${counts.in_progress})` },
            { id: 'warning' as const, label: `Pelanggaran (${counts.warning})` },
            { id: 'locked' as const, label: `Terkunci (${counts.locked})` },
            {
              id: 'pending_grading' as const,
              label: `Perlu Koreksi (${counts.pendingGrading})`,
            },
            { id: 'finished' as const, label: `Selesai (${counts.finished})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari NISN, nama, atau kelas..."
            className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm focus:border-[#1e4e8c] focus:outline-none"
          />
        </div>
      </div>

      {/* Main Proctor Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">Peserta &amp; Kelas</th>
                <th className="px-4 py-3">Mata Pelajaran</th>
                <th className="px-4 py-3 text-right">Progres</th>
                <th className="px-4 py-3">Status Pengawasan</th>
                <th className="px-4 py-3 text-right">Nilai &amp; KKM</th>
                <th className="px-4 py-3 text-right">Tindakan Proktor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredSessions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">
                    Belum ada peserta aktif yang sesuai filter ini.
                  </td>
                </tr>
              ) : (
                filteredSessions.map((session) => {
                  const kkm = kkmByExamId.get(session.examId) ?? 75;
                  const isFinished = session.status === 'finished';
                  const isGraded = session.gradingStatus === 'graded';
                  const passedKkm = session.score >= kkm;

                  return (
                    <tr key={session.id} className="hover:bg-slate-50/75">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{session.studentName}</div>
                        <div className="text-xs text-slate-500 font-mono-tabular">
                          {session.nisn} · {session.className}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-800">{session.subject}</div>
                        <div className="text-xs text-slate-500">{session.gradeLevel}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono-tabular text-slate-800">
                        {session.answeredCount}/{session.totalQuestions}
                      </td>
                      <td className="px-4 py-3">
                        {session.status === 'locked_violation' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-red-700">
                            <Lock className="h-3.5 w-3.5 shrink-0" />
                            Terkunci ({session.violationCount}/3)
                          </span>
                        ) : session.status === 'violation_warning' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            Pelanggaran [{session.violationCount}/3]
                          </span>
                        ) : isFinished ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                              Selesai
                            </span>
                            <div className="text-[11px] font-semibold">
                              {isGraded ? (
                                <span className="text-emerald-700">Nilai Dirilis</span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-amber-700">
                                  <Clock className="h-3 w-3" />
                                  Menunggu Koreksi Guru
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1e4e8c]">
                            Sedang Mengerjakan
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {isFinished ? (
                          <div className="space-y-0.5">
                            <div className="font-mono-tabular font-bold text-slate-900">
                              {session.score}
                            </div>
                            <div
                              className={`text-[10px] font-bold ${
                                !isGraded
                                  ? 'text-amber-700'
                                  : passedKkm
                                  ? 'text-emerald-700'
                                  : 'text-red-700'
                              }`}
                            >
                              {!isGraded
                                ? 'Draft'
                                : passedKkm
                                ? `≥ KKM (${kkm})`
                                : `< KKM (${kkm})`}
                            </div>
                          </div>
                        ) : (
                          <span className="font-mono-tabular text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-2">
                          {isFinished && onGradeSession && (
                            <Button
                              size="sm"
                              variant={isGraded ? 'secondary' : 'primary'}
                              onClick={() => onGradeSession(session)}
                            >
                              <ClipboardCheck className="h-3.5 w-3.5" />
                              <span>{isGraded ? 'Edit Nilai' : 'Koreksi & Rilis'}</span>
                            </Button>
                          )}
                          {(session.status === 'locked_violation' ||
                            session.violationCount > 0) &&
                            !isFinished && (
                              <Button
                                size="sm"
                                variant="warning"
                                disabled={busyId === session.id}
                                onClick={() => handleAction(session.id, onUnlockViolation)}
                              >
                                <Unlock className="h-3.5 w-3.5" />
                                Buka Kunci Pelanggaran
                              </Button>
                            )}
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busyId === session.id}
                            onClick={() => handleAction(session.id, onResetLogin)}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Reset Login
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Real-Time Violation Audit Trail */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-red-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Catatan Pelanggaran Real-Time ({violationLogs.length})
            </h3>
          </div>
        </div>
        <div className="max-h-64 overflow-y-auto divide-y divide-slate-200">
          {violationLogs.length === 0 ? (
            <p className="px-5 py-6 text-xs text-slate-500 text-center">
              Belum ada aktivitas mencurigakan yang tercatat.
            </p>
          ) : (
            violationLogs.slice(0, 30).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="font-semibold text-slate-900">
                    {log.studentName}{' '}
                    <span className="font-mono-tabular text-slate-500">({log.nisn})</span>
                  </div>
                  <div className="text-slate-600">{log.detail}</div>
                </div>
                <span className="font-mono-tabular font-bold text-red-700 shrink-0">
                  Strike {log.strikeNumber}/3 · {log.type}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
