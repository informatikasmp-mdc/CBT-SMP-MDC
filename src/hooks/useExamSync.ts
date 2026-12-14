import { useCallback, useEffect, useRef, useState } from 'react';
import { finishAndGradeExam, isAnswerProvided, syncExamAnswers } from '../lib/supabase';
import { AnswerValue, LocalExamCache } from '../types/database';

export type SyncStatus = 'saved_local' | 'syncing' | 'synced' | 'offline_queued';

function storageKey(sessionId: string): string {
  return `cbt_exam_cache_v1_${sessionId}`;
}

export function loadLocalExamCache(sessionId: string): LocalExamCache | null {
  try {
    const raw = localStorage.getItem(storageKey(sessionId));
    if (!raw) return null;
    return JSON.parse(raw) as LocalExamCache;
  } catch {
    return null;
  }
}

export function saveLocalExamCache(cache: LocalExamCache): void {
  try {
    localStorage.setItem(storageKey(cache.sessionId), JSON.stringify(cache));
  } catch (err) {
    console.error('Gagal menyimpan cache lokal ujian:', err);
  }
}

export function clearLocalExamCache(sessionId: string): void {
  try {
    localStorage.removeItem(storageKey(sessionId));
  } catch {
    // ignore
  }
}

export function useExamSync(initialCache: LocalExamCache, isLocked: boolean) {
  const [cache, setCache] = useState<LocalExamCache>(initialCache);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('synced');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const cacheRef = useRef(cache);
  const debounceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    cacheRef.current = cache;
    saveLocalExamCache(cache);
  }, [cache]);

  const countAnswered = useCallback((answers: Record<string, AnswerValue>) => {
    return Object.values(answers).filter((v) => isAnswerProvided(v)).length;
  }, []);

  const pushSyncToServer = useCallback(async () => {
    if (isLocked) return;
    const latest = cacheRef.current;
    setSyncStatus('syncing');
    try {
      await syncExamAnswers(
        latest.sessionId,
        latest.answers,
        latest.flaggedQuestions,
        countAnswered(latest.answers)
      );
      setSyncStatus('synced');
    } catch {
      setSyncStatus('offline_queued');
    }
  }, [countAnswered, isLocked]);

  const scheduleDebouncedSync = useCallback(() => {
    setSyncStatus('saved_local');
    if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = window.setTimeout(() => {
      void pushSyncToServer();
    }, 2500);
  }, [pushSyncToServer]);

  // Retry queued sync when browser comes back online
  useEffect(() => {
    const handleOnline = () => {
      if (syncStatus === 'offline_queued' || syncStatus === 'saved_local') {
        void pushSyncToServer();
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [pushSyncToServer, syncStatus]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    };
  }, []);

  const setAnswer = useCallback(
    (questionId: string, value: AnswerValue) => {
      if (isLocked) return;
      setCache((prev) => ({
        ...prev,
        answers: {
          ...prev.answers,
          [questionId]: value,
        },
      }));
      scheduleDebouncedSync();
    },
    [isLocked, scheduleDebouncedSync]
  );

  const toggleFlag = useCallback(
    (questionId: string) => {
      if (isLocked) return;
      setCache((prev) => {
        const exists = prev.flaggedQuestions.includes(questionId);
        const flaggedQuestions = exists
          ? prev.flaggedQuestions.filter((id) => id !== questionId)
          : [...prev.flaggedQuestions, questionId];
        return { ...prev, flaggedQuestions };
      });
      scheduleDebouncedSync();
    },
    [isLocked, scheduleDebouncedSync]
  );

  const setCurrentIndex = useCallback((index: number) => {
    setCache((prev) => ({ ...prev, currentIndex: index }));
  }, []);

  const submitFinalExam = useCallback(async () => {
    if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    setIsSubmitting(true);
    try {
      const latest = cacheRef.current;
      const result = await finishAndGradeExam({
        sessionId: latest.sessionId,
        examId: latest.examId,
        answers: latest.answers,
        flaggedQuestions: latest.flaggedQuestions,
      });
      clearLocalExamCache(latest.sessionId);
      return result;
    } finally {
      setIsSubmitting(false);
    }
  }, []);

  return {
    cache,
    syncStatus,
    isSubmitting,
    answeredCount: countAnswered(cache.answers),
    setAnswer,
    toggleFlag,
    setCurrentIndex,
    submitFinalExam,
    pushSyncToServer,
  };
}
