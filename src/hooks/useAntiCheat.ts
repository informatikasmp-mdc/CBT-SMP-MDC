import { useCallback, useEffect, useRef, useState } from 'react';
import { recordViolationStrike } from '../lib/supabase';
import { ViolationType } from '../types/database';

interface UseAntiCheatOptions {
  enabled: boolean;
  sessionId: string;
  examId: string;
  nisn: string;
  studentName: string;
  initialStrikes: number;
  initiallyLocked: boolean;
}

export interface AntiCheatState {
  strikes: number;
  isLocked: boolean;
  isFullscreen: boolean;
  warningModalOpen: boolean;
  lastViolationMessage: string;
  shortcutToast: string | null;
  enterFullscreen: () => Promise<void>;
  dismissWarning: () => Promise<void>;
  syncRemoteState: (remoteStrikes: number, remoteLocked: boolean) => void;
}

function playWarningAlarm(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.14, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };

    playTone(880, now, 0.16);
    playTone(660, now + 0.18, 0.22);
    playTone(880, now + 0.42, 0.25);
  } catch {
    // Audio playback blocked by browser autoplay policy; visual warning remains active
  }
}

export function useAntiCheat(options: UseAntiCheatOptions): AntiCheatState {
  const {
    enabled,
    sessionId,
    examId,
    nisn,
    studentName,
    initialStrikes,
    initiallyLocked,
  } = options;

  const [strikes, setStrikes] = useState(initialStrikes);
  const [isLocked, setIsLocked] = useState(initiallyLocked);
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement));
  const [warningModalOpen, setWarningModalOpen] = useState(false);
  const [lastViolationMessage, setLastViolationMessage] = useState('');
  const [shortcutToast, setShortcutToast] = useState<string | null>(null);

  const strikesRef = useRef(initialStrikes);
  const lockedRef = useRef(initiallyLocked);
  const lastStrikeTimestampRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    strikesRef.current = initialStrikes;
    setStrikes(initialStrikes);
  }, [initialStrikes]);

  useEffect(() => {
    lockedRef.current = initiallyLocked;
    setIsLocked(initiallyLocked);
  }, [initiallyLocked]);

  const showShortcutNotice = useCallback((msg: string) => {
    setShortcutToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setShortcutToast(null), 2600);
  }, []);

  const enterFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      setIsFullscreen(true);
    } catch {
      // Browser iframe may restrict fullscreen in nested preview; handled via visual banner
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
  }, []);

  const triggerStrike = useCallback(
    async (type: ViolationType, detail: string) => {
      if (!enabled || lockedRef.current) return;
      const now = Date.now();
      // Cooldown 1200ms so simultaneous blur + visibilitychange counts as 1 violation event
      if (now - lastStrikeTimestampRef.current < 1200) return;
      lastStrikeTimestampRef.current = now;

      const nextStrike = Math.min(3, strikesRef.current + 1);
      strikesRef.current = nextStrike;
      setStrikes(nextStrike);
      setLastViolationMessage(detail);
      playWarningAlarm();

      if (nextStrike >= 3) {
        lockedRef.current = true;
        setIsLocked(true);
        setWarningModalOpen(false);
      } else {
        setWarningModalOpen(true);
      }

      try {
        await recordViolationStrike({
          sessionId,
          examId,
          nisn,
          studentName,
          type,
          detail,
          nextStrikeNumber: nextStrike,
        });
      } catch (err) {
        console.error('Gagal mengirim log pelanggaran:', err);
      }
    },
    [enabled, sessionId, examId, nisn, studentName]
  );

  const dismissWarning = useCallback(async () => {
    setWarningModalOpen(false);
    await enterFullscreen();
  }, [enterFullscreen]);

  const syncRemoteState = useCallback((remoteStrikes: number, remoteLocked: boolean) => {
    strikesRef.current = remoteStrikes;
    lockedRef.current = remoteLocked;
    setStrikes(remoteStrikes);
    setIsLocked(remoteLocked);
    if (!remoteLocked && remoteStrikes === 0) {
      setWarningModalOpen(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;

    const handleVisibilityChange = () => {
      if (document.hidden) {
        void triggerStrike(
          'tab_switch',
          'Terdeteksi berpindah tab atau meminimalkan jendela browser saat ujian berlangsung.'
        );
      }
    };

    const handleWindowBlur = () => {
      // Allow students to interact with embedded exam video players without triggering a false blur strike
      window.setTimeout(() => {
        const activeEl = document.activeElement;
        if (
          activeEl instanceof HTMLIFrameElement &&
          activeEl.getAttribute('data-exam-media') === 'true'
        ) {
          return;
        }
        if (document.hidden) return;
        void triggerStrike(
          'window_blur',
          'Fokus jendela ujian hilang (Alt+Tab atau membuka aplikasi lain terdeteksi).'
        );
      }, 60);
    };

    const handleFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (!active && enabled && !lockedRef.current) {
        void triggerStrike(
          'fullscreen_exit',
          'Anda keluar dari mode Layar Penuh (Fullscreen) sebelum ujian selesai.'
        );
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      showShortcutNotice('Klik kanan dinonaktifkan selama ujian berlangsung.');
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const isCtrlOrMeta = e.ctrlKey || e.metaKey;

      if (
        e.key === 'F12' ||
        (isCtrlOrMeta && ['c', 'v', 'x', 'u', 's', 'p', 'a'].includes(key)) ||
        (isCtrlOrMeta && e.shiftKey && ['i', 'j', 'c'].includes(key))
      ) {
        e.preventDefault();
        e.stopPropagation();
        showShortcutNotice(`Pintasan ${e.key.toUpperCase()} diblokir oleh sistem ujian.`);
      }
    };

    const handleCopyPaste = (e: ClipboardEvent) => {
      e.preventDefault();
      showShortcutNotice('Salin / tempel teks diblokir selama ujian.');
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('copy', handleCopyPaste);
    document.addEventListener('cut', handleCopyPaste);
    document.addEventListener('paste', handleCopyPaste);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('copy', handleCopyPaste);
      document.removeEventListener('cut', handleCopyPaste);
      document.removeEventListener('paste', handleCopyPaste);
    };
  }, [enabled, triggerStrike, showShortcutNotice]);

  return {
    strikes,
    isLocked,
    isFullscreen,
    warningModalOpen,
    lastViolationMessage,
    shortcutToast,
    enterFullscreen,
    dismissWarning,
    syncRemoteState,
  };
}
