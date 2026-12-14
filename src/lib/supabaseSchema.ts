/**
 * Complete PostgreSQL DDL + RLS + Realtime publication SQL script
 * for running CBT - MDC on Supabase.
 */

export const SUPABASE_SCHEMA_SQL = `-- ============================================================
-- SKEMA DATABASE CBT - MDC UNTUK SUPABASE (POSTGRESQL)
-- Jalankan seluruh skrip ini di Supabase Dashboard -> SQL Editor
-- ============================================================

-- 1. Tabel Jadwal & Pengaturan Ujian
CREATE TABLE IF NOT EXISTS public.exams (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subject TEXT NOT NULL,
  grade_level TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  kkm NUMERIC NOT NULL DEFAULT 75,
  token_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  question_count INTEGER NOT NULL DEFAULT 0,
  selected_question_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Tabel Token Ujian (Khusus Admin & Lookup Hash untuk Siswa)
CREATE TABLE IF NOT EXISTS public.exam_admin_secrets (
  exam_id TEXT PRIMARY KEY REFERENCES public.exams(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.exam_tokens (
  token_hash TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Tabel Wacana / Stimulus (Teks, Tabel, Grafik, Gambar, Video)
CREATE TABLE IF NOT EXISTS public.narratives (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  video_url TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Tabel Bank Soal (7 Tipe Soal + KaTeX + WebP)
CREATE TABLE IF NOT EXISTS public.questions (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  narrative_id TEXT NOT NULL DEFAULT '',
  order_index INTEGER NOT NULL DEFAULT 1,
  type TEXT NOT NULL,
  prompt TEXT NOT NULL,
  image_url TEXT NOT NULL DEFAULT '',
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_option_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  essay_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  matching_pairs JSONB NOT NULL DEFAULT '[]'::jsonb,
  weight NUMERIC NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Paket Soal Terkompilasi (Single-Fetch Tanpa Kunci Jawaban)
CREATE TABLE IF NOT EXISTS public.exam_packages (
  exam_id TEXT PRIMARY KEY REFERENCES public.exams(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subject TEXT NOT NULL,
  grade_level TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  kkm NUMERIC NOT NULL DEFAULT 75,
  narratives JSONB NOT NULL DEFAULT '[]'::jsonb,
  questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Kunci Jawaban Ujian untuk Penilaian Otomatis
CREATE TABLE IF NOT EXISTS public.exam_answer_keys (
  exam_id TEXT PRIMARY KEY REFERENCES public.exams(id) ON DELETE CASCADE,
  keys JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Tabel Peserta & Lookup Autentikasi Siswa
CREATE TABLE IF NOT EXISTS public.students (
  nisn TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  grade_level TEXT NOT NULL,
  class_name TEXT NOT NULL,
  auth_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.student_auth (
  auth_hash TEXT PRIMARY KEY,
  nisn TEXT NOT NULL REFERENCES public.students(nisn) ON DELETE CASCADE,
  name TEXT NOT NULL,
  grade_level TEXT NOT NULL,
  class_name TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Tabel Sesi Ujian Peserta (Proktor Real-Time & Anti-Cheat)
CREATE TABLE IF NOT EXISTS public.exam_sessions (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  exam_title TEXT NOT NULL,
  subject TEXT NOT NULL,
  grade_level TEXT NOT NULL,
  nisn TEXT NOT NULL,
  student_name TEXT NOT NULL,
  class_name TEXT NOT NULL,
  owner_uid TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'in_progress',
  grading_status TEXT NOT NULL DEFAULT 'pending_manual',
  violation_count INTEGER NOT NULL DEFAULT 0,
  answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  flagged_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  question_order JSONB NOT NULL DEFAULT '[]'::jsonb,
  answered_count INTEGER NOT NULL DEFAULT 0,
  total_questions INTEGER NOT NULL DEFAULT 0,
  score NUMERIC NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  manual_scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  manual_notes JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ NULL
);

-- Upgrade idempoten untuk instalasi Supabase yang sudah ada sebelumnya
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS kkm NUMERIC NOT NULL DEFAULT 75;
ALTER TABLE public.exams ADD COLUMN IF NOT EXISTS selected_question_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.exam_packages ADD COLUMN IF NOT EXISTS kkm NUMERIC NOT NULL DEFAULT 75;
ALTER TABLE public.exam_sessions ADD COLUMN IF NOT EXISTS grading_status TEXT NOT NULL DEFAULT 'pending_manual';
ALTER TABLE public.exam_sessions ADD COLUMN IF NOT EXISTS manual_scores JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.exam_sessions ADD COLUMN IF NOT EXISTS manual_notes JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 9. Tabel Log Pelanggaran Anti-Cheat
CREATE TABLE IF NOT EXISTS public.violation_logs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES public.exam_sessions(id) ON DELETE CASCADE,
  exam_id TEXT NOT NULL,
  nisn TEXT NOT NULL,
  student_name TEXT NOT NULL,
  owner_uid TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL,
  detail TEXT NOT NULL,
  strike_number INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indeks Performa (Untuk 200-500+ peserta bersamaan)
CREATE INDEX IF NOT EXISTS idx_narratives_exam ON public.narratives (exam_id);
CREATE INDEX IF NOT EXISTS idx_questions_exam_order ON public.questions (exam_id, order_index);
CREATE INDEX IF NOT EXISTS idx_sessions_exam ON public.exam_sessions (exam_id);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON public.exam_sessions (status);
CREATE INDEX IF NOT EXISTS idx_vlogs_created ON public.violation_logs (created_at DESC);

-- Aktifkan Row Level Security (RLS)
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_admin_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.narratives ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_answer_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_auth ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.violation_logs ENABLE ROW LEVEL SECURITY;

-- Kebijakan Akses CBT (Mendukung login Google Admin & login NISN Siswa via Client API)
-- Catatan Produksi: Anda dapat memperketat policy tabel admin dengan Supabase Auth JWT email check.
DROP POLICY IF EXISTS "cbt_public_access_exams" ON public.exams;
CREATE POLICY "cbt_public_access_exams" ON public.exams FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "cbt_public_access_secrets" ON public.exam_admin_secrets;
CREATE POLICY "cbt_public_access_secrets" ON public.exam_admin_secrets FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "cbt_public_access_tokens" ON public.exam_tokens;
CREATE POLICY "cbt_public_access_tokens" ON public.exam_tokens FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "cbt_public_access_narratives" ON public.narratives;
CREATE POLICY "cbt_public_access_narratives" ON public.narratives FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "cbt_public_access_questions" ON public.questions;
CREATE POLICY "cbt_public_access_questions" ON public.questions FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "cbt_public_access_packages" ON public.exam_packages;
CREATE POLICY "cbt_public_access_packages" ON public.exam_packages FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "cbt_public_access_answer_keys" ON public.exam_answer_keys;
CREATE POLICY "cbt_public_access_answer_keys" ON public.exam_answer_keys FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "cbt_public_access_students" ON public.students;
CREATE POLICY "cbt_public_access_students" ON public.students FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "cbt_public_access_student_auth" ON public.student_auth;
CREATE POLICY "cbt_public_access_student_auth" ON public.student_auth FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "cbt_public_access_sessions" ON public.exam_sessions;
CREATE POLICY "cbt_public_access_sessions" ON public.exam_sessions FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "cbt_public_access_vlogs" ON public.violation_logs;
CREATE POLICY "cbt_public_access_vlogs" ON public.violation_logs FOR ALL USING (true) WITH CHECK (true);

-- 10. Tabel Pengaturan Aplikasi (Password Admin yang Dapat Diganti)
CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cbt_public_access_app_settings" ON public.app_settings;
CREATE POLICY "cbt_public_access_app_settings" ON public.app_settings FOR ALL USING (true) WITH CHECK (true);

-- Aktifkan Supabase Realtime untuk Monitoring Proktor Langsung
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'exam_sessions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.exam_sessions;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'violation_logs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.violation_logs;
  END IF;
END $$;

-- Segarkan cache skema API PostgREST agar kolom baru langsung terbaca
NOTIFY pgrst, 'reload schema';
`;
