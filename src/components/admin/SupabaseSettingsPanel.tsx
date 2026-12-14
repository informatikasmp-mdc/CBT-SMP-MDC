import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { migrateFirestoreToSupabase } from '../../lib/supabase';
import {
  SupabaseConnectionTestResult,
  testSupabaseConnection,
} from '../../lib/supabaseBackend';
import {
  DatabaseProvider,
  getStoredDatabaseConfig,
  saveDatabaseConfig,
  validateSupabasePublicCredentials,
} from '../../lib/supabaseConfig';
import { SUPABASE_SCHEMA_SQL } from '../../lib/supabaseSchema';
import { Button } from '../common/Button';

interface SupabaseSettingsPanelProps {
  onConfigApplied: () => Promise<void>;
}

export const SupabaseSettingsPanel: React.FC<SupabaseSettingsPanelProps> = ({
  onConfigApplied,
}) => {
  const initial = getStoredDatabaseConfig();
  const [activeConfig, setActiveConfig] = useState(initial);
  const [provider, setProvider] = useState<DatabaseProvider>(initial.provider);
  const [supabaseUrl, setSupabaseUrl] = useState(initial.supabaseUrl);
  const [supabaseAnonKey, setSupabaseAnonKey] = useState(initial.supabaseAnonKey);
  const [showKey, setShowKey] = useState(false);

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [testResult, setTestResult] = useState<SupabaseConnectionTestResult | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [sqlExpanded, setSqlExpanded] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const handleTestConnection = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const result = await testSupabaseConnection(supabaseUrl, supabaseAnonKey);
      setTestResult(result);
    } finally {
      setTesting(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      if (provider === 'supabase') {
        const validationErr = validateSupabasePublicCredentials(supabaseUrl, supabaseAnonKey);
        if (validationErr) {
          throw new Error(validationErr);
        }
        const test = await testSupabaseConnection(supabaseUrl, supabaseAnonKey);
        setTestResult(test);
        if (!test.ok) {
          throw new Error(test.message);
        }
        if (!test.tablesReady) {
          throw new Error(
            'Koneksi API berhasil, tetapi tabel CBT di Supabase belum dibuat. Jalankan Skrip SQL terlebih dahulu di Supabase SQL Editor.'
          );
        }
      }

      const nextConfig = {
        provider,
        supabaseUrl: supabaseUrl.trim().replace(/\/+$/, ''),
        supabaseAnonKey: supabaseAnonKey.trim(),
      };
      await saveDatabaseConfig(nextConfig);
      const updated = getStoredDatabaseConfig();
      setActiveConfig(updated);
      await onConfigApplied();

      setFeedback({
        type: 'success',
        text:
          provider === 'supabase'
            ? 'Koneksi Supabase berhasil disimpan dan langsung diaktifkan untuk seluruh aplikasi (admin & siswa).'
            : 'Penyedia database dikembalikan ke Firebase Firestore (Default).',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan koneksi.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSwitchBackToFirebase = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      await saveDatabaseConfig({
        provider: 'firebase',
        supabaseUrl: supabaseUrl.trim().replace(/\/+$/, ''),
        supabaseAnonKey: supabaseAnonKey.trim(),
      });
      setProvider('firebase');
      setActiveConfig(getStoredDatabaseConfig());
      await onConfigApplied();
      setFeedback({
        type: 'success',
        text: 'Aplikasi sekarang kembali menggunakan Firebase Firestore sebagai database aktif.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal beralih ke Firebase.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleMigrateFromFirestore = async () => {
    setMigrating(true);
    setFeedback(null);
    try {
      const validationErr = validateSupabasePublicCredentials(supabaseUrl, supabaseAnonKey);
      if (validationErr) {
        throw new Error(validationErr);
      }

      const test = await testSupabaseConnection(supabaseUrl, supabaseAnonKey);
      setTestResult(test);
      if (!test.ok || !test.tablesReady) {
        throw new Error(test.message);
      }

      // Ensure credentials are stored locally before running migration
      await saveDatabaseConfig({
        provider: 'supabase',
        supabaseUrl: supabaseUrl.trim().replace(/\/+$/, ''),
        supabaseAnonKey: supabaseAnonKey.trim(),
      });
      setProvider('supabase');
      setActiveConfig(getStoredDatabaseConfig());

      const summary = await migrateFirestoreToSupabase();
      await onConfigApplied();
      setFeedback({
        type: 'success',
        text: `Migrasi selesai! Tersalin ${summary.exams} ujian, ${summary.narratives} wacana, ${summary.questions} soal, dan ${summary.students} peserta ke Supabase.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memigrasi data ke Supabase.',
      });
    } finally {
      setMigrating(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SCHEMA_SQL);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      setFeedback({
        type: 'error',
        text: 'Tidak dapat menyalin otomatis. Silakan gunakan tombol Unduh schema_supabase.sql.',
      });
    }
  };

  const handleDownloadSql = () => {
    const blob = new Blob([SUPABASE_SCHEMA_SQL], { type: 'application/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'schema_supabase_cbt_mdc.sql';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Status Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-[#1e4e8c]/10 p-2.5 text-[#1e4e8c]">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Database Aktif Saat Ini
            </p>
            <h2 className="text-base font-bold text-slate-950 mt-0.5">
              {activeConfig.provider === 'supabase'
                ? 'Supabase PostgreSQL & Realtime'
                : 'Firebase Firestore (Default)'}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {activeConfig.provider === 'supabase'
                ? `Terhubung ke: ${activeConfig.supabaseUrl || 'URL belum terpasang'}`
                : 'Menggunakan database Firebase bawaan. Anda dapat beralih ke Supabase kapan saja di bawah ini.'}
            </p>
          </div>
        </div>

        {activeConfig.provider === 'supabase' && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={saving}
            onClick={handleSwitchBackToFirebase}
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            <span>Kembali ke Firebase Default</span>
          </Button>
        )}
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-medium flex items-start gap-2.5 ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-700" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Connection Form */}
      <form
        onSubmit={handleSaveConfig}
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
      >
        <div>
          <h3 className="text-sm font-bold text-slate-950">Pengaturan Koneksi API Supabase</h3>
          <p className="text-xs text-slate-600 mt-1">
            Masukkan kredensial API publik dari proyek Supabase Anda. Setelah disimpan, seluruh
            perangkat admin maupun siswa akan otomatis membaca konfigurasi ini.
          </p>
        </div>

        {/* Provider Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label
            className={`flex items-start gap-3 rounded-lg border p-3.5 cursor-pointer transition-colors ${
              provider === 'firebase'
                ? 'border-[#1e4e8c] bg-blue-50/50'
                : 'border-slate-200 hover:bg-slate-50'
            }`}
          >
            <input
              type="radio"
              name="dbProvider"
              value="firebase"
              checked={provider === 'firebase'}
              onChange={() => setProvider('firebase')}
              className="mt-1 accent-[#1e4e8c]"
            />
            <div>
              <div className="text-sm font-bold text-slate-900">Firebase Firestore (Default)</div>
              <div className="text-xs text-slate-600 mt-0.5">
                Database bawaan terintegrasi langsung tanpa perlu setup SQL tambahan.
              </div>
            </div>
          </label>

          <label
            className={`flex items-start gap-3 rounded-lg border p-3.5 cursor-pointer transition-colors ${
              provider === 'supabase'
                ? 'border-[#1e4e8c] bg-blue-50/50'
                : 'border-slate-200 hover:bg-slate-50'
            }`}
          >
            <input
              type="radio"
              name="dbProvider"
              value="supabase"
              checked={provider === 'supabase'}
              onChange={() => setProvider('supabase')}
              className="mt-1 accent-[#1e4e8c]"
            />
            <div>
              <div className="text-sm font-bold text-slate-900">Supabase (PostgreSQL)</div>
              <div className="text-xs text-slate-600 mt-0.5">
                Simpan jadwal, bank soal, data peserta, dan monitor proktor di database Supabase.
              </div>
            </div>
          </label>
        </div>

        {/* Inputs */}
        <div className="grid grid-cols-1 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Supabase Project URL
            </label>
            <input
              type="url"
              value={supabaseUrl}
              onChange={(e) => {
                setSupabaseUrl(e.target.value);
                setTestResult(null);
              }}
              placeholder="https://xxxxxxxxxxxxxxxxxxxx.supabase.co"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular text-slate-900"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Diambil dari menu Supabase Dashboard &rarr; Project Settings &rarr; Data API / API
              Settings &rarr; Project URL.
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Supabase Anon / Publishable Key (Public)
            </label>
            <div className="flex gap-2">
              <input
                type={showKey ? 'text' : 'password'}
                value={supabaseAnonKey}
                onChange={(e) => {
                  setSupabaseAnonKey(e.target.value);
                  setTestResult(null);
                }}
                placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9... atau sb_publishable_..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular text-slate-900"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setShowKey((prev) => !prev)}
                title={showKey ? 'Sembunyikan Key' : 'Tampilkan Key'}
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              <span>
                <strong>Penting Keamanan:</strong> Gunakan hanya kunci publik (
                <code>anon</code> / <code>publishable</code>). Jangan pernah memasukkan{' '}
                <code>service_role</code> atau <code>sb_secret_</code> key ke browser; sistem akan
                menolaknya secara otomatis.
              </span>
            </div>
          </div>
        </div>

        {/* Test Result */}
        {testResult && (
          <div
            className={`rounded-lg border px-4 py-3 text-xs font-medium flex flex-wrap items-start justify-between gap-2.5 ${
              testResult.ok && testResult.tablesReady && !testResult.schemaOutdated
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : testResult.ok
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            <div className="flex items-start gap-2.5 flex-1 min-w-[220px]">
              {testResult.ok && testResult.tablesReady && !testResult.schemaOutdated ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              )}
              <span>{testResult.message}</span>
            </div>
            {testResult.schemaOutdated && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSqlExpanded(true);
                  void handleCopySql();
                }}
              >
                <Copy className="h-3.5 w-3.5 text-[#1e4e8c]" />
                <span>{copiedSql ? 'SQL Tersalin!' : 'Salin Skrip SQL Pembaruan'}</span>
              </Button>
            )}
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={testing || saving || migrating}
            onClick={handleTestConnection}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} />
            <span>{testing ? 'Menguji Koneksi...' : 'Tes Koneksi & Cek Tabel'}</span>
          </Button>

          <Button type="submit" variant="primary" size="sm" disabled={saving || testing || migrating}>
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{saving ? 'Menyimpan...' : 'Simpan & Terapkan Koneksi'}</span>
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={migrating || saving || testing}
            onClick={handleMigrateFromFirestore}
          >
            <ArrowRightLeft className="h-3.5 w-3.5 text-[#1e4e8c]" />
            <span>
              {migrating
                ? 'Sedang Memigrasi...'
                : 'Migrasi Data dari Firebase ke Supabase'}
            </span>
          </Button>
        </div>
      </form>

      {/* SQL Schema Box */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-950">
              Skrip SQL Pembentuk Tabel CBT di Supabase
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Salin atau unduh skrip ini, lalu jalankan di menu <strong>SQL Editor</strong>{' '}
              Supabase untuk membuat seluruh tabel, indeks, kebijakan RLS, dan Realtime.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={handleCopySql}>
              <Copy className="h-3.5 w-3.5 text-[#1e4e8c]" />
              <span>{copiedSql ? 'SQL Tersalin!' : 'Salin Skrip SQL'}</span>
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={handleDownloadSql}>
              <Download className="h-3.5 w-3.5 text-emerald-700" />
              <span>Unduh schema_supabase.sql</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSqlExpanded((prev) => !prev)}
            >
              {sqlExpanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>Tutup Pratinjau</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>Lihat Skrip SQL</span>
                </>
              )}
            </Button>
          </div>
        </div>

        {sqlExpanded && (
          <pre className="max-h-80 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-4 text-xs text-slate-100 font-mono leading-relaxed">
            {SUPABASE_SCHEMA_SQL}
          </pre>
        )}
      </div>

      {/* Step-by-step Guide */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <h3 className="text-sm font-bold text-slate-950">
          Panduan Langkah demi Langkah Menghubungkan ke Supabase
        </h3>
        <ol className="space-y-3 text-xs text-slate-700 leading-relaxed list-decimal pl-5">
          <li>
            <strong>Buat Proyek Baru di Supabase:</strong> Masuk ke{' '}
            <code>https://supabase.com/dashboard</code>, klik <strong>New Project</strong>, pilih
            organisasi, isi nama proyek (misal <em>cbt-mdc</em>), buat Password Database, pilih
            region terdekat (misal <em>Singapore</em>), lalu tunggu hingga proyek aktif.
          </li>
          <li>
            <strong>Buat Tabel Database CBT:</strong> Di sidebar Supabase, buka{' '}
            <strong>SQL Editor</strong> &rarr; <strong>New Query</strong>. Klik tombol{' '}
            <strong>Salin Skrip SQL</strong> di atas, tempel ke editor, lalu klik{' '}
            <strong>Run</strong> sampai muncul status <em>Success</em>. Skrip ini membuat 11 tabel
            CBT, indeks pencarian, kebijakan RLS, serta mengaktifkan Supabase Realtime untuk monitor
            proktor.
          </li>
          <li>
            <strong>Ambil URL dan Kunci API Publik:</strong> Buka menu{' '}
            <strong>Project Settings</strong> (ikon roda gigi) &rarr; <strong>API / Data API</strong>
            . Salin <strong>Project URL</strong> (<code>https://....supabase.co</code>) dan kunci{' '}
            <strong>anon / publishable</strong>. Jangan pernah menyalin <code>service_role</code>{' '}
            atau <code>sb_secret_</code>.
          </li>
          <li>
            <strong>Hubungkan via Menu Admin Ini:</strong> Pilih opsi{' '}
            <strong>Supabase (PostgreSQL)</strong> di form di atas, tempel{' '}
            <strong>Project URL</strong> &amp; <strong>Anon / Publishable Key</strong>, lalu klik{' '}
            <strong>Tes Koneksi &amp; Cek Tabel</strong>. Jika status hijau bertuliskan{' '}
            <em>Seluruh tabel CBT siap digunakan</em>, klik{' '}
            <strong>Simpan &amp; Terapkan Koneksi</strong>.
          </li>
          <li>
            <strong>Migrasi Data Lama &amp; Environment Opsional:</strong> Bila Anda sudah memiliki
            soal atau data peserta di Firebase, klik{' '}
            <strong>Migrasi Data dari Firebase ke Supabase</strong> untuk menyalin semuanya
            otomatis. Untuk deployment mandiri, Anda juga bisa mengisi{' '}
            <code>VITE_SUPABASE_URL</code> dan <code>VITE_SUPABASE_ANON_KEY</code> pada variabel
            environment aplikasi.
          </li>
        </ol>
      </div>
    </div>
  );
};
