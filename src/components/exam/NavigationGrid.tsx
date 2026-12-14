import React from 'react';
import { X } from 'lucide-react';
import { isAnswerProvided } from '../../lib/supabase';
import { AnswerValue, PackageQuestion } from '../../types/database';

interface NavigationGridProps {
  questions: PackageQuestion[];
  answers: Record<string, AnswerValue>;
  flaggedQuestions: string[];
  currentIndex: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectQuestion: (index: number) => void;
}

export const NavigationGrid: React.FC<NavigationGridProps> = ({
  questions,
  answers,
  flaggedQuestions,
  currentIndex,
  mobileOpen,
  onCloseMobile,
  onSelectQuestion,
}) => {
  const isAnswered = (qId: string): boolean => isAnswerProvided(answers[qId]);

  const gridContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <h3 className="text-sm font-bold text-slate-900">Daftar Nomor Soal</h3>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
          aria-label="Tutup navigasi soal"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto cbt-scroll p-4">
        <div className="grid grid-cols-5 gap-2">
          {questions.map((q, idx) => {
            const flagged = flaggedQuestions.includes(q.id);
            const answered = isAnswered(q.id);
            const isCurrent = idx === currentIndex;

            let colorClass =
              'border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50';
            let statusWord = 'Belum dijawab';

            if (flagged) {
              colorClass =
                'border-amber-500 bg-amber-400 text-slate-950 hover:bg-amber-500';
              statusWord = 'Ragu-ragu';
            } else if (answered) {
              colorClass =
                'border-emerald-700 bg-emerald-600 text-white hover:bg-emerald-700';
              statusWord = 'Sudah dijawab';
            }

            return (
              <button
                key={q.id}
                type="button"
                title={`Soal ${idx + 1}: ${statusWord}`}
                aria-label={`Soal ${idx + 1}, ${statusWord}`}
                onClick={() => {
                  onSelectQuestion(idx);
                  onCloseMobile();
                }}
                className={`relative h-10 rounded-lg border font-mono-tabular text-sm font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2b6cb0] ${colorClass} ${
                  isCurrent ? 'ring-2 ring-[#1e4e8c] ring-offset-2' : ''
                }`}
              >
                {idx + 1}
              </button>
            );
          })}
        </div>
      </div>

      <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 space-y-2 text-xs text-slate-700">
        <div className="flex items-center gap-2">
          <span className="h-3.5 w-3.5 rounded bg-emerald-600 border border-emerald-700 shrink-0" />
          <span>Hijau: Sudah dijawab</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-3.5 w-3.5 rounded bg-amber-400 border border-amber-500 shrink-0" />
          <span>Kuning: Ragu-ragu</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-3.5 w-3.5 rounded bg-white border border-slate-300 shrink-0" />
          <span>Putih: Belum dijawab</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:flex w-64 shrink-0 flex-col rounded-xl border border-slate-200 bg-white overflow-hidden">
        {gridContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/50 lg:hidden">
          <div className="w-72 max-w-[85vw] bg-white h-full shadow-xl border-l border-slate-200">
            {gridContent}
          </div>
        </div>
      )}
    </>
  );
};
