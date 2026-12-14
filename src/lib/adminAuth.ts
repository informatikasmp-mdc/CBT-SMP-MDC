import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { getActiveSupabaseClient, isSupabaseActive } from './supabaseConfig';

export interface AdminPasswordRecord {
  salt: string;
  passwordHash: string;
  iterations: number;
  updatedBy: string;
  updatedAt?: unknown;
}

const LOCAL_ADMIN_AUTH_KEY = 'cbt_mdc_admin_auth_v1';
const ADMIN_SESSION_STORAGE_KEY = 'cbt_mdc_admin_unlocked_v1';
const DEFAULT_PBKDF2_ITERATIONS = 100000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function generateSaltHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function hashAdminPassword(
  password: string,
  saltHex: string,
  iterations = DEFAULT_PBKDF2_ITERATIONS
): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBytes = hexToBytes(saltHex);
  const saltBuffer = saltBytes.buffer.slice(
    saltBytes.byteOffset,
    saltBytes.byteOffset + saltBytes.byteLength
  ) as ArrayBuffer;
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

function readLocalAdminRecord(): AdminPasswordRecord | null {
  try {
    const raw = localStorage.getItem(LOCAL_ADMIN_AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AdminPasswordRecord>;
    if (
      typeof parsed.salt === 'string' &&
      typeof parsed.passwordHash === 'string' &&
      typeof parsed.iterations === 'number'
    ) {
      return {
        salt: parsed.salt,
        passwordHash: parsed.passwordHash,
        iterations: parsed.iterations,
        updatedBy: parsed.updatedBy || 'admin',
      };
    }
  } catch {
    // Ignore local cache read errors
  }
  return null;
}

function writeLocalAdminRecord(record: AdminPasswordRecord): void {
  try {
    localStorage.setItem(
      LOCAL_ADMIN_AUTH_KEY,
      JSON.stringify({
        salt: record.salt,
        passwordHash: record.passwordHash,
        iterations: record.iterations,
        updatedBy: record.updatedBy,
      })
    );
  } catch {
    // Ignore storage quota issues
  }
}

export function isAdminSessionUnlocked(): boolean {
  try {
    return sessionStorage.getItem(ADMIN_SESSION_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAdminSessionUnlocked(unlocked: boolean): void {
  try {
    if (unlocked) {
      sessionStorage.setItem(ADMIN_SESSION_STORAGE_KEY, '1');
    } else {
      sessionStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore sessionStorage errors
  }
}

export async function getStoredAdminPasswordRecord(): Promise<AdminPasswordRecord | null> {
  if (isSupabaseActive()) {
    try {
      const sb = getActiveSupabaseClient();
      const { data, error } = await sb
        .from('app_settings')
        .select('value')
        .eq('key', 'admin_auth')
        .maybeSingle();

      if (!error && data?.value) {
        const val = data.value as Partial<AdminPasswordRecord>;
        if (val.salt && val.passwordHash && typeof val.iterations === 'number') {
          const rec: AdminPasswordRecord = {
            salt: val.salt,
            passwordHash: val.passwordHash,
            iterations: val.iterations,
            updatedBy: val.updatedBy || 'admin',
          };
          writeLocalAdminRecord(rec);
          return rec;
        }
      }
    } catch {
      // Fall back to Firestore or local cache if app_settings table is not yet created
    }
  }

  try {
    const snap = await getDoc(doc(db, 'app_config', 'admin_auth'));
    if (snap.exists()) {
      const data = snap.data() as Partial<AdminPasswordRecord>;
      if (data.salt && data.passwordHash && typeof data.iterations === 'number') {
        const rec: AdminPasswordRecord = {
          salt: data.salt,
          passwordHash: data.passwordHash,
          iterations: data.iterations,
          updatedBy: data.updatedBy || 'admin',
        };
        writeLocalAdminRecord(rec);
        return rec;
      }
    }
  } catch {
    // Fall back to local cache
  }

  return readLocalAdminRecord();
}

export async function hasConfiguredAdminPassword(): Promise<boolean> {
  const record = await getStoredAdminPasswordRecord();
  return record !== null;
}

export async function saveInitialAdminPassword(
  newPassword: string,
  updatedBy = 'admin'
): Promise<void> {
  const clean = newPassword.trim();
  if (clean.length < 6) {
    throw new Error('Password Admin minimal 6 karakter.');
  }

  const existing = await getStoredAdminPasswordRecord();
  if (existing) {
    throw new Error('Password Admin sudah dibuat sebelumnya. Silakan masukkan password Anda.');
  }

  const salt = generateSaltHex(16);
  const passwordHash = await hashAdminPassword(clean, salt, DEFAULT_PBKDF2_ITERATIONS);
  const record: AdminPasswordRecord = {
    salt,
    passwordHash,
    iterations: DEFAULT_PBKDF2_ITERATIONS,
    updatedBy: (auth.currentUser?.email || updatedBy).slice(0, 160),
  };

  if (isSupabaseActive()) {
    const sb = getActiveSupabaseClient();
    const { error } = await sb.from('app_settings').upsert({
      key: 'admin_auth',
      value: record,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      const code = error.code || '';
      const msg = error.message || '';
      if (code === '42P01' || code === 'PGRST205' || msg.includes('app_settings')) {
        // Table not added yet in Supabase: try Firestore app_config/admin_auth
        await setDoc(doc(db, 'app_config', 'admin_auth'), {
          ...record,
          updatedAt: serverTimestamp(),
        });
      } else {
        throw new Error(msg);
      }
    }
    writeLocalAdminRecord(record);
    return;
  }

  await setDoc(doc(db, 'app_config', 'admin_auth'), {
    ...record,
    updatedAt: serverTimestamp(),
  });
  writeLocalAdminRecord(record);
}

export async function verifyAdminPassword(password: string): Promise<boolean> {
  const record = await getStoredAdminPasswordRecord();
  if (!record) return false;
  const candidateHash = await hashAdminPassword(password.trim(), record.salt, record.iterations);
  return timingSafeEqualHex(candidateHash, record.passwordHash);
}

export async function changeAdminPassword(params: {
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  const cleanCurrent = params.currentPassword.trim();
  const cleanNew = params.newPassword.trim();

  if (cleanNew.length < 6) {
    throw new Error('Password Admin baru minimal 6 karakter.');
  }

  const existing = await getStoredAdminPasswordRecord();
  if (existing) {
    const validCurrent = await verifyAdminPassword(cleanCurrent);
    if (!validCurrent) {
      throw new Error('Password Admin saat ini tidak sesuai.');
    }
  }

  const salt = generateSaltHex(16);
  const passwordHash = await hashAdminPassword(cleanNew, salt, DEFAULT_PBKDF2_ITERATIONS);
  const record: AdminPasswordRecord = {
    salt,
    passwordHash,
    iterations: DEFAULT_PBKDF2_ITERATIONS,
    updatedBy: (auth.currentUser?.email || 'admin').slice(0, 160),
  };

  if (isSupabaseActive()) {
    const sb = getActiveSupabaseClient();
    const { error } = await sb.from('app_settings').upsert({
      key: 'admin_auth',
      value: record,
      updated_at: new Date().toISOString(),
    });
    if (!error) {
      writeLocalAdminRecord(record);
      return;
    }
    const code = error.code || '';
    const msg = error.message || '';
    if (code !== '42P01' && code !== 'PGRST205' && !msg.includes('app_settings')) {
      throw new Error(msg);
    }
  }

  try {
    await setDoc(doc(db, 'app_config', 'admin_auth'), {
      ...record,
      updatedAt: serverTimestamp(),
    });
    writeLocalAdminRecord(record);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission')) {
      throw new Error(
        'Untuk mengganti password di Firebase Firestore, hubungkan akun Google Admin terlebih dahulu di banner atas (atau aktifkan database Supabase).'
      );
    }
    throw err;
  }
}

export async function resetAdminPasswordWithGoogleAdmin(newPassword: string): Promise<void> {
  const cleanNew = newPassword.trim();
  if (cleanNew.length < 6) {
    throw new Error('Password Admin baru minimal 6 karakter.');
  }
  const salt = generateSaltHex(16);
  const passwordHash = await hashAdminPassword(cleanNew, salt, DEFAULT_PBKDF2_ITERATIONS);
  const record: AdminPasswordRecord = {
    salt,
    passwordHash,
    iterations: DEFAULT_PBKDF2_ITERATIONS,
    updatedBy: (auth.currentUser?.email || 'admin').slice(0, 160),
  };

  if (isSupabaseActive()) {
    const sb = getActiveSupabaseClient();
    const { error } = await sb.from('app_settings').upsert({
      key: 'admin_auth',
      value: record,
      updated_at: new Date().toISOString(),
    });
    if (!error) {
      writeLocalAdminRecord(record);
      return;
    }
  }

  await setDoc(doc(db, 'app_config', 'admin_auth'), {
    ...record,
    updatedAt: serverTimestamp(),
  });
  writeLocalAdminRecord(record);
}
