import React, { useEffect, useRef, useState } from 'react';
import { Clock, AlertTriangle } from 'lucide-react';

interface TimerProps {
  startedAtMs: number;
  durationMinutes: number;
  paused?: boolean;
  onTimeUp: () => void;
}

function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}

export const Timer: React.FC<TimerProps> = ({
  startedAtMs,
  durationMinutes,
  paused = false,
  onTimeUp,
}) => {
  const endMs = startedAtMs + durationMinutes * 60 * 1000;
  const [remainingMs, setRemainingMs] = useState(() => Math.max(0, endMs - Date.now()));
  const firedRef = useRef(false);

  useEffect(() => {
    if (paused) return;
    const tick = () => {
      const next = Math.max(0, endMs - Date.now());
      setRemainingMs(next);
      if (next <= 0 && !firedRef.current) {
        firedRef.current = true;
        onTimeUp();
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [endMs, paused, onTimeUp]);

  const isCritical = remainingMs > 0 && remainingMs <= 5 * 60 * 1000;

  return (
    <div
      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-semibold ${
        isCritical
          ? 'border-red-300 bg-red-50 text-red-700'
          : 'border-slate-200 bg-slate-50 text-slate-800'
      }`}
      aria-live="polite"
    >
      {isCritical ? (
        <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
      ) : (
        <Clock className="h-4 w-4 shrink-0 text-[#1e4e8c]" />
      )}
      <span className="text-xs font-medium text-slate-500 hidden sm:inline">Sisa Waktu</span>
      <span className="font-mono-tabular tracking-tight">{formatRemaining(remainingMs)}</span>
    </div>
  );
};
