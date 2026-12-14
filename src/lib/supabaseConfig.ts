import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';

export type DatabaseProvider = 'firebase' | 'supabase';

export interface SupabaseConnectionConfig {
  provider: DatabaseProvider;
  supabaseUrl: string;
  supabaseAnonKey: string;
  updatedAt?: string;
}

const STORAGE_KEY = 'cbt_mdc_supabase_config_v1';

let cachedClient: SupabaseClient | null = null;
let cachedClientKey = '';

function readEnvSupabaseConfig(): { url: string; anonKey: string } {
  const url = (import.meta.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
  return { url, anonKey };
}

/**
 * Validates that a supplied key is a public Supabase Anon / Publishable key
 * and strictly blocks private service_role or sb_secret_ keys from browser config.
 */
export function validateSupabasePublicCredentials(url: string, anonKey: string): string | null {
  const cleanUrl = url.trim();
  const cleanKey = anonKey.trim();

  if (!cleanUrl) {
    return 'Project URL Supabase wajib diisi (contoh: https://abcdefg.supabase.co).';
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(cleanUrl);
  } catch {
    return 'Format Project URL Supabase tidak valid.';
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.hostname !== 'localhost') {
    return 'Project URL Supabase harus menggunakan protokol HTTPS.';
  }

  if (!cleanKey) {
    return 'Anon / Publishable Key Supabase wajib diisi.';
  }

  if (cleanKey.startsWith('sb_secret_')) {
    return 'Ditolak demi keamanan: Jangan gunakan Secret Key (sb_secret_...). Gunakan hanya Anon / Publishable Key.';
  }

  // Inspect JWT payload if key is JWT format (eyJ...)
  const parts = cleanKey.split('.');
  if (parts.length === 3) {
    try {
      const payloadJson = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
      const payload = JSON.parse(payloadJson) as { role?: string };
      if (payload.role === 'service_role') {
        return 'Ditolak demi keamanan: Jangan masukkan service_role key di browser. Gunakan anon public key.';
      }
    } catch {
      // Ignore non-JSON payloads
    }
  }

  return null;
}

export function getStoredDatabaseConfig(): SupabaseConnectionConfig {
  const env = readEnvSupabaseConfig();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SupabaseConnectionConfig>;
      const provider: DatabaseProvider = parsed.provider === 'supabase' ? 'supabase' : 'firebase';
      const supabaseUrl = (parsed.supabaseUrl || env.url || '').trim();
      const supabaseAnonKey = (parsed.supabaseAnonKey || env.anonKey || '').trim();
      return {
        provider,
        supabaseUrl,
        supabaseAnonKey,
        updatedAt: parsed.updatedAt,
      };
    }
  } catch {
    // Ignore localStorage parse failures
  }

  if (env.url && env.anonKey && !validateSupabasePublicCredentials(env.url, env.anonKey)) {
    return {
      provider: 'supabase',
      supabaseUrl: env.url,
      supabaseAnonKey: env.anonKey,
    };
  }

  return {
    provider: 'firebase',
    supabaseUrl: env.url,
    supabaseAnonKey: env.anonKey,
  };
}

export function setLocalDatabaseConfig(config: SupabaseConnectionConfig): void {
  const normalized: SupabaseConnectionConfig = {
    provider: config.provider,
    supabaseUrl: config.supabaseUrl.trim().replace(/\/+$/, ''),
    supabaseAnonKey: config.supabaseAnonKey.trim(),
    updatedAt: config.updatedAt || new Date().toISOString(),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota issues
  }
  cachedClient = null;
  cachedClientKey = '';
}

export async function syncDatabaseConfigFromFirestore(): Promise<SupabaseConnectionConfig> {
  const local = getStoredDatabaseConfig();

  try {
    const snap = await getDoc(doc(db, 'app_config', 'database'));
    if (!snap.exists()) return local;
    const data = snap.data() as {
      provider?: string;
      supabaseUrl?: string;
      supabaseAnonKey?: string;
    };
    const provider: DatabaseProvider = data.provider === 'supabase' ? 'supabase' : 'firebase';
    const supabaseUrl = (data.supabaseUrl || '').trim();
    const supabaseAnonKey = (data.supabaseAnonKey || '').trim();

    if (provider === 'supabase' && validateSupabasePublicCredentials(supabaseUrl, supabaseAnonKey)) {
      return local;
    }

    const synced: SupabaseConnectionConfig = {
      provider,
      supabaseUrl,
      supabaseAnonKey,
      updatedAt: new Date().toISOString(),
    };
    setLocalDatabaseConfig(synced);
    return synced;
  } catch {
    return local;
  }
}

export async function saveDatabaseConfig(config: SupabaseConnectionConfig): Promise<void> {
  if (config.provider === 'supabase') {
    const err = validateSupabasePublicCredentials(config.supabaseUrl, config.supabaseAnonKey);
    if (err) throw new Error(err);
  } else if (config.supabaseUrl || config.supabaseAnonKey) {
    const err = validateSupabasePublicCredentials(config.supabaseUrl, config.supabaseAnonKey);
    if (err) throw new Error(err);
  }

  const cleanUrl = config.supabaseUrl.trim().replace(/\/+$/, '');
  const cleanKey = config.supabaseAnonKey.trim();

  setLocalDatabaseConfig({
    provider: config.provider,
    supabaseUrl: cleanUrl,
    supabaseAnonKey: cleanKey,
  });

  // Also sync public config to Firestore app_config/database so student browsers use it automatically
  if (auth.currentUser?.email) {
    try {
      await setDoc(doc(db, 'app_config', 'database'), {
        provider: config.provider,
        supabaseUrl: cleanUrl.slice(0, 300),
        supabaseAnonKey: cleanKey.slice(0, 600),
        updatedBy: auth.currentUser.email.slice(0, 160),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Allow standalone local mode even if Firestore is unavailable
    }
  }
}

export function isSupabaseActive(): boolean {
  const cfg = getStoredDatabaseConfig();
  if (cfg.provider !== 'supabase') return false;
  return !validateSupabasePublicCredentials(cfg.supabaseUrl, cfg.supabaseAnonKey);
}

export function createSupabaseClientForCredentials(url: string, anonKey: string): SupabaseClient {
  return createClient(url.trim().replace(/\/+$/, ''), anonKey.trim(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export function getActiveSupabaseClient(): SupabaseClient {
  const cfg = getStoredDatabaseConfig();
  const validationError = validateSupabasePublicCredentials(cfg.supabaseUrl, cfg.supabaseAnonKey);
  if (validationError) {
    throw new Error(validationError);
  }
  const cacheKey = `${cfg.supabaseUrl}::${cfg.supabaseAnonKey}`;
  if (cachedClient && cachedClientKey === cacheKey) {
    return cachedClient;
  }
  cachedClient = createSupabaseClientForCredentials(cfg.supabaseUrl, cfg.supabaseAnonKey);
  cachedClientKey = cacheKey;
  return cachedClient;
}
