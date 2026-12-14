/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { isAdminSessionUnlocked, setAdminSessionUnlocked } from './lib/adminAuth';
import { auth, googleAuthProvider, testConnection } from './lib/firebase';
import { checkIsAdminUser } from './lib/supabase';
import { syncDatabaseConfigFromFirestore } from './lib/supabaseConfig';
import { AdminDashboard, AdminTab } from './pages/AdminDashboard';
import { ExamPage } from './pages/ExamPage';
import { LoginPage } from './pages/LoginPage';
import { LocalExamCache } from './types/database';

type AppView = 'login' | 'exam' | 'admin';

interface ActiveExamPayload {
  cache: LocalExamCache;
  initialStrikes: number;
  initiallyLocked: boolean;
  examTitle: string;
  subject: string;
}

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isFirebaseAdmin, setIsFirebaseAdmin] = useState(false);
  const [adminUnlocked, setAdminUnlocked] = useState<boolean>(() => isAdminSessionUnlocked());
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTab>('monitor');
  const [recoveredViaGoogle, setRecoveredViaGoogle] = useState(false);
  const [view, setView] = useState<AppView>(() =>
    isAdminSessionUnlocked() ? 'admin' : 'login'
  );
  const [activeExam, setActiveExam] = useState<ActiveExamPayload | null>(null);

  useEffect(() => {
    let mounted = true;
    void testConnection();

    const init = async () => {
      await syncDatabaseConfigFromFirestore();
      const unsub = onAuthStateChanged(auth, async (user) => {
        if (!mounted) return;
        setFirebaseUser(user);
        if (user) {
          const [adminFlag] = await Promise.all([
            checkIsAdminUser(),
            syncDatabaseConfigFromFirestore(),
          ]);
          if (mounted) setIsFirebaseAdmin(adminFlag);
        } else {
          if (mounted) setIsFirebaseAdmin(false);
        }
        if (mounted) setAuthReady(true);
      });
      return unsub;
    };

    let unsubRef: (() => void) | undefined;
    void init().then((u) => {
      unsubRef = u;
    });

    return () => {
      mounted = false;
      unsubRef?.();
    };
  }, []);

  const handleConnectGoogleAdmin = async () => {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    const adminFlag = await checkIsAdminUser();
    if (!adminFlag) {
      await signOut(auth);
      setIsFirebaseAdmin(false);
      throw new Error(
        `Akun ${cred.user.email || 'Google ini'} tidak terdaftar sebagai Admin sekolah.`
      );
    }
    setIsFirebaseAdmin(true);
  };

  const handleAdminGoogleRecovery = async () => {
    await handleConnectGoogleAdmin();
    setAdminSessionUnlocked(true);
    setAdminUnlocked(true);
    setRecoveredViaGoogle(true);
    setAdminInitialTab('security');
    setView('admin');
  };

  const handleAdminSignOut = async () => {
    setAdminSessionUnlocked(false);
    setAdminUnlocked(false);
    setRecoveredViaGoogle(false);
    setAdminInitialTab('monitor');
    if (auth.currentUser) {
      await signOut(auth);
    }
    setActiveExam(null);
    setView('login');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-[#2b6cb0] to-[#1a365d] flex items-center justify-center p-6">
        <div className="rounded-xl bg-white px-6 py-4 text-sm font-semibold text-slate-800 shadow-lg">
          Menyiapkan sistem CBT - MDC...
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      {view === 'exam' && activeExam ? (
        <ExamPage
          initialCache={activeExam.cache}
          initialStrikes={activeExam.initialStrikes}
          initiallyLocked={activeExam.initiallyLocked}
          examTitle={activeExam.examTitle}
          subject={activeExam.subject}
          onExitToLogin={() => {
            setActiveExam(null);
            setView('login');
          }}
        />
      ) : view === 'admin' && adminUnlocked ? (
        <AdminDashboard
          user={firebaseUser}
          isFirebaseAdmin={isFirebaseAdmin}
          initialTab={adminInitialTab}
          recoveredViaGoogle={recoveredViaGoogle}
          onClearGoogleRecovery={() => setRecoveredViaGoogle(false)}
          onConnectGoogleAdmin={handleConnectGoogleAdmin}
          onSignOut={handleAdminSignOut}
        />
      ) : (
        <LoginPage
          onEnterExam={(payload) => {
            setActiveExam(payload);
            setView('exam');
          }}
          onEnterAdmin={(tab = 'monitor') => {
            setAdminSessionUnlocked(true);
            setAdminUnlocked(true);
            setRecoveredViaGoogle(false);
            setAdminInitialTab(tab);
            setView('admin');
          }}
          onAdminGoogleRecovery={handleAdminGoogleRecovery}
        />
      )}
    </ErrorBoundary>
  );
}
