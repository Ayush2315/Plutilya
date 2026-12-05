import type * as SQLite from 'expo-sqlite';
import { openPlutilyaDb } from '../db/dbClient';
import type { UserAccount } from '../db/authRepo';
import { getSetting, setSetting } from '../db/settingsRepo';
import { getMyTrustReport } from '../db/splitsRepo';
import { normalizeUsername } from '../utils/authValidation';
import {
  filterNewRemoteExpenses,
  makeLocalSyncId,
  sanitizeSupabaseUrl,
  type RemoteExpenseRecord,
} from '../utils/syncUtils';

const DB_NAME = 'plutilya.db';

export const SUPABASE_URL_KEY = 'supabase_url';
export const SUPABASE_ANON_KEY = 'supabase_anon_key';
export const SUPABASE_TOKEN_KEY = 'supabase_access_token';
export const SUPABASE_USER_ID_KEY = 'supabase_user_id';
export const SUPABASE_LAST_SYNC_KEY = 'supabase_last_synced_at';
export const SUPABASE_AUTO_SYNC_KEY = 'supabase_auto_sync';

export interface SupabaseConfigState {
  url: string | null;
  anonKey: string | null;
  cloudUserId: string | null;
  hasCloudSession: boolean;
  lastSyncedAt: string | null;
  autoSync: boolean;
}

export interface RemoteProfileRecord {
  id: string;
  username: string;
  display_name: string;
  phone_number: string | null;
  payment_qr_uri: string | null;
  avatar_url: string | null;
  bio: string | null;
  is_public: boolean;
  trust_score: number;
  updated_at: string;
}

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  return openPlutilyaDb();
}

export async function getSupabaseConfig(): Promise<SupabaseConfigState> {
  const [savedUrl, savedKey, token, cloudUserId, lastSyncedAt, autoSync] =
    await Promise.all([
      getSetting(SUPABASE_URL_KEY),
      getSetting(SUPABASE_ANON_KEY),
      getSetting(SUPABASE_TOKEN_KEY),
      getSetting(SUPABASE_USER_ID_KEY),
      getSetting(SUPABASE_LAST_SYNC_KEY),
      getSetting(SUPABASE_AUTO_SYNC_KEY),
    ]);

  const envUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? null;
  const envKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? null;

  return {
    url: savedUrl || envUrl || null,
    anonKey: savedKey || envKey || null,
    cloudUserId,
    hasCloudSession: Boolean(token && cloudUserId),
    lastSyncedAt,
    autoSync: autoSync === 'true',
  };
}

export async function saveSupabaseConfig(
  rawUrl: string,
  rawAnonKey: string,
  autoSync?: boolean,
): Promise<{ url: string | null; anonKey: string | null }> {
  const trimmedUrl = rawUrl.trim();
  const trimmedKey = rawAnonKey.trim();

  if (trimmedUrl) {
    const clean = sanitizeSupabaseUrl(trimmedUrl);
    if (!clean) {
      throw new Error('Enter a valid HTTPS Supabase URL (e.g. https://xyz.supabase.co).');
    }
    await setSetting(SUPABASE_URL_KEY, clean);
  } else {
    await setSetting(SUPABASE_URL_KEY, '');
  }

  await setSetting(SUPABASE_ANON_KEY, trimmedKey);
  if (autoSync !== undefined) {
    await setSetting(SUPABASE_AUTO_SYNC_KEY, autoSync ? 'true' : 'false');
  }

  return {
    url: trimmedUrl ? sanitizeSupabaseUrl(trimmedUrl) : null,
    anonKey: trimmedKey || null,
  };
}

function buildRestHeaders(anonKey: string, token?: string | null): Record<string, string> {
  const headers: Record<string, string> = { apikey: anonKey };
  const candidate = token || (anonKey.startsWith('eyJ') ? anonKey : null);
  if (candidate && candidate.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${candidate}`;
  }
  return headers;
}

export async function testSupabaseConnection(): Promise<{ ok: boolean; message: string }> {
  const cfg = await getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) {
    return { ok: false, message: 'Enter both Supabase URL and Publishable / Anon Key first.' };
  }
  const resp = await fetch(`${cfg.url}/auth/v1/settings`, {
    headers: buildRestHeaders(cfg.anonKey),
  });
  if (!resp.ok) {
    return {
      ok: false,
      message: `Supabase returned HTTP ${resp.status}. Check your URL and Key.`,
    };
  }
  return { ok: true, message: 'Connected to Supabase!' };
}

export async function saveCloudTokens(
  accessToken: string,
  cloudUserId: string,
): Promise<void> {
  await setSetting(SUPABASE_TOKEN_KEY, accessToken);
  await setSetting(SUPABASE_USER_ID_KEY, cloudUserId);
}

export async function isRemoteUsernameAvailable(
  rawUsername: string,
  excludeCloudUserId?: string | null,
): Promise<boolean> {
  const cfg = await getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) return true;
  const clean = normalizeUsername(rawUsername);
  if (!clean) return false;

  const token = await getSetting(SUPABASE_TOKEN_KEY);
  try {
    const resp = await fetch(
      `${cfg.url}/rest/v1/profiles?username=eq.${encodeURIComponent(clean)}&select=id&limit=1`,
      { headers: buildRestHeaders(cfg.anonKey, token) },
    );
    if (!resp.ok) return true;
    const rows = (await resp.json()) as { id: string }[];
    if (rows.length === 0) return true;
    if (excludeCloudUserId && rows[0].id === excludeCloudUserId) return true;
    return false;
  } catch {
    return true;
  }
}

export async function signUpCloudAuth(params: {
  email: string;
  password: string;
  username: string;
  displayName?: string;
  phoneNumber?: string | null;
}): Promise<{
  needsEmailConfirmation: boolean;
  cloudUserId: string;
  accessToken?: string;
}> {
  const cfg = await getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error('Supabase is not configured.');
  }

  const avail = await isRemoteUsernameAvailable(params.username);
  if (!avail) {
    throw new Error(`@${normalizeUsername(params.username)} is already taken.`);
  }

  const redirectTo =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : undefined;

  const resp = await fetch(`${cfg.url}/auth/v1/signup`, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: params.email.trim().toLowerCase(),
      password: params.password,
      data: {
        username: normalizeUsername(params.username),
        display_name: (params.displayName ?? '').trim() || `@${normalizeUsername(params.username)}`,
        phone_number: params.phoneNumber?.trim() || null,
      },
      ...(redirectTo ? { email_redirect_to: redirectTo } : {}),
    }),
  });

  const data = (await resp.json()) as {
    access_token?: string;
    id?: string;
    user?: { id?: string; identities?: unknown[]; confirmation_sent_at?: string };
    error_description?: string;
    msg?: string;
  };

  const userId = data.user?.id || data.id;
  if (!resp.ok || !userId) {
    throw new Error(
      data.error_description || data.msg || 'Could not create account.',
    );
  }

  // Supabase returns empty identities array if email is already registered when email confirmation is on
  if (Array.isArray(data.user?.identities) && data.user.identities.length === 0) {
    throw new Error('An account with this email already exists. Please sign in.');
  }

  if (data.access_token) {
    await saveCloudTokens(data.access_token, userId);
    return { needsEmailConfirmation: false, cloudUserId: userId, accessToken: data.access_token };
  }

  return { needsEmailConfirmation: true, cloudUserId: userId };
}

export async function resendCloudConfirmation(email: string): Promise<void> {
  const cfg = await getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error('Supabase is not configured.');
  }
  const resp = await fetch(`${cfg.url}/auth/v1/resend`, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      type: 'signup',
      email: email.trim().toLowerCase(),
    }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { msg?: string; error_description?: string };
    throw new Error(err.error_description || err.msg || 'Could not resend confirmation email.');
  }
}

export async function signInCloudAuth(params: {
  email: string;
  password: string;
}): Promise<{
  cloudUserId: string;
  accessToken: string;
  email: string;
  username: string;
  displayName: string;
  phoneNumber: string | null;
  paymentQrUri: string | null;
  avatarUrl: string | null;
  bio: string | null;
  isPublic: boolean;
}> {
  const cfg = await getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error('Supabase is not configured.');
  }

  const resp = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: params.email.trim().toLowerCase(),
      password: params.password,
    }),
  });

  const data = (await resp.json()) as {
    access_token?: string;
    user?: {
      id?: string;
      email?: string;
      user_metadata?: {
        username?: string;
        display_name?: string;
        phone_number?: string | null;
      };
    };
    error?: string;
    error_code?: string;
    error_description?: string;
    msg?: string;
  };

  if (!resp.ok || !data.access_token || !data.user?.id) {
    const msg = data.error_description || data.msg || 'Invalid credentials.';
    if (/email not confirmed/i.test(msg) || data.error_code === 'email_not_confirmed') {
      throw new Error('EMAIL_NOT_CONFIRMED');
    }
    throw new Error(msg);
  }

  const token = data.access_token;
  const userId = data.user.id;
  await saveCloudTokens(token, userId);

  // Fetch existing remote profile or initialize it from user_metadata
  let remoteProfile: RemoteProfileRecord | null = null;
  const profResp = await fetch(
    `${cfg.url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=*&limit=1`,
    { headers: buildRestHeaders(cfg.anonKey, token) },
  );
  if (profResp.ok) {
    const list = (await profResp.json()) as RemoteProfileRecord[];
    remoteProfile = list[0] ?? null;
  }

  const meta = data.user.user_metadata ?? {};
  const resolvedEmail = data.user.email || params.email.trim().toLowerCase();
  const resolvedUsername =
    remoteProfile?.username ||
    meta.username ||
    resolvedEmail.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 18);
  const resolvedDisplay =
    remoteProfile?.display_name || meta.display_name || `@${resolvedUsername}`;
  const resolvedPhone = remoteProfile?.phone_number ?? meta.phone_number ?? null;

  if (!remoteProfile) {
    await fetch(`${cfg.url}/rest/v1/profiles`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        id: userId,
        username: resolvedUsername,
        display_name: resolvedDisplay,
        phone_number: resolvedPhone,
        is_public: true,
        trust_score: 0,
        updated_at: new Date().toISOString(),
      }),
    });
  }

  return {
    cloudUserId: userId,
    accessToken: token,
    email: resolvedEmail,
    username: resolvedUsername,
    displayName: resolvedDisplay,
    phoneNumber: resolvedPhone,
    paymentQrUri: remoteProfile?.payment_qr_uri ?? null,
    avatarUrl: remoteProfile?.avatar_url ?? null,
    bio: remoteProfile?.bio ?? null,
    isPublic: remoteProfile ? remoteProfile.is_public : true,
  };
}

export async function pushProfileChangesToCloud(localUser: UserAccount): Promise<void> {
  const cfg = await getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey || !cfg.cloudUserId) return;
  const token = await getSetting(SUPABASE_TOKEN_KEY);
  if (!token) return;
  await pushProfileToCloud(cfg.url, cfg.anonKey, token, cfg.cloudUserId, localUser);
}

export async function signInCloudAccount(params: {
  email: string;
  password: string;
  isSignUp: boolean;
  localUser?: UserAccount | null;
}): Promise<{ cloudUserId: string }> {
  const cfg = await getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error('Configure Supabase URL & Anon Key in Settings first.');
  }

  const endpoint = params.isSignUp
    ? `${cfg.url}/auth/v1/signup`
    : `${cfg.url}/auth/v1/token?grant_type=password`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: params.email.trim().toLowerCase(),
      password: params.password,
    }),
  });

  const data = (await resp.json()) as {
    access_token?: string;
    user?: { id?: string };
    error_description?: string;
    msg?: string;
  };

  if (!resp.ok || !data.access_token || !data.user?.id) {
    throw new Error(
      data.error_description ||
        data.msg ||
        'Cloud sign-in failed. If you just signed up, verify email confirmation in Supabase.',
    );
  }

  await setSetting(SUPABASE_TOKEN_KEY, data.access_token);
  await setSetting(SUPABASE_USER_ID_KEY, data.user.id);

  if (params.localUser) {
    await pushProfileToCloud(cfg.url, cfg.anonKey, data.access_token, data.user.id, params.localUser);
  }

  return { cloudUserId: data.user.id };
}

export async function signOutCloudAccount(): Promise<void> {
  await setSetting(SUPABASE_TOKEN_KEY, '');
  await setSetting(SUPABASE_USER_ID_KEY, '');
}

async function pushProfileToCloud(
  url: string,
  anonKey: string,
  token: string,
  cloudUserId: string,
  localUser: UserAccount,
): Promise<void> {
  const trust = await getMyTrustReport();
  await fetch(`${url}/rest/v1/profiles`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify({
      id: cloudUserId,
      username: localUser.username,
      display_name: localUser.display_name,
      phone_number: localUser.phone_number,
      payment_qr_uri: localUser.payment_qr_uri,
      avatar_url: localUser.avatar_url,
      bio: localUser.bio,
      is_public: (localUser.is_public ?? 1) === 1,
      trust_score: trust.score,
      updated_at: new Date().toISOString(),
    }),
  });
}

export async function syncWithSupabase(
  localUser?: UserAccount | null,
): Promise<{ pushed: number; pulled: number; lastSyncedAt: string }> {
  const cfg = await getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error('Supabase URL and Anon Key are required.');
  }
  const token = await getSetting(SUPABASE_TOKEN_KEY);
  if (!token || !cfg.cloudUserId) {
    throw new Error('Sign in to Cloud Sync in Settings first.');
  }

  const db = await getDb();

  // 1. Ensure sync_id on local expenses
  const missingIds = await db.getAllAsync<{ id: number; timestamp: string }>(
    `SELECT id, timestamp FROM expenses WHERE sync_id IS NULL`,
  );
  for (const row of missingIds) {
    await db.runAsync(`UPDATE expenses SET sync_id = ? WHERE id = ?`, [
      makeLocalSyncId(row.id, row.timestamp),
      row.id,
    ]);
  }

  // 2. Push unsynced local expenses
  const unsynced = await db.getAllAsync<{
    id: number;
    sync_id: string;
    amount: number;
    merchant: string;
    app_name: string | null;
    category: string;
    source: string;
    notes: string | null;
    payment_state: 'paid' | 'unpaid';
    is_immutable: number;
    timestamp: string;
  }>(
    `SELECT id, sync_id, amount, merchant, app_name, category, source, notes,
            COALESCE(payment_state, 'paid') AS payment_state,
            COALESCE(is_immutable, 0) AS is_immutable,
            timestamp
     FROM expenses
     WHERE synced_at IS NULL`,
  );

  let pushed = 0;
  if (unsynced.length > 0) {
    const payload = unsynced.map((e) => ({
      sync_id: e.sync_id,
      created_by: cfg.cloudUserId,
      amount: e.amount,
      merchant: e.merchant,
      app_name: e.app_name,
      category: e.category,
      source: e.source,
      notes: e.notes,
      payment_state: e.payment_state,
      is_immutable: e.is_immutable === 1,
      timestamp: e.timestamp.includes('T')
        ? e.timestamp
        : `${e.timestamp.replace(' ', 'T')}Z`,
    }));

    const pushResp = await fetch(`${cfg.url}/rest/v1/expenses`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify(payload),
    });

    if (!pushResp.ok) {
      throw new Error(`Push failed (HTTP ${pushResp.status}).`);
    }

    for (const e of unsynced) {
      await db.runAsync(`UPDATE expenses SET synced_at = datetime('now') WHERE id = ?`, [
        e.id,
      ]);
    }
    pushed = unsynced.length;
  }

  // 3. Pull remote expenses & deduplicate by sync_id
  const pullResp = await fetch(
    `${cfg.url}/rest/v1/expenses?select=*&order=timestamp.desc&limit=200`,
    {
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${token}`,
      },
    },
  );
  if (!pullResp.ok) {
    throw new Error(`Pull failed (HTTP ${pullResp.status}).`);
  }

  const remoteRows = (await pullResp.json()) as RemoteExpenseRecord[];
  const localSyncRows = await db.getAllAsync<{ sync_id: string }>(
    `SELECT sync_id FROM expenses WHERE sync_id IS NOT NULL`,
  );
  const existingSet = new Set(localSyncRows.map((r) => r.sync_id));
  const toInsert = filterNewRemoteExpenses(remoteRows, existingSet);

  for (const r of toInsert) {
    const safeSource =
      r.source === 'sms' || r.source === 'notification' || r.source === 'ocr'
        ? r.source
        : 'manual';
    await db.runAsync(
      `INSERT INTO expenses
         (amount, merchant, app_name, category, source, timestamp, notes, payment_state, is_immutable, sync_id, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      [
        r.amount,
        r.merchant,
        r.app_name,
        r.category,
        safeSource,
        r.timestamp,
        r.notes,
        r.payment_state,
        r.is_immutable ? 1 : 0,
        r.sync_id,
      ],
    );
  }

  // 4. Sync profile & Trust Score
  if (localUser) {
    await pushProfileToCloud(cfg.url, cfg.anonKey, token, cfg.cloudUserId, localUser);
  }

  const nowIso = new Date().toISOString();
  await setSetting(SUPABASE_LAST_SYNC_KEY, nowIso);
  return { pushed, pulled: toInsert.length, lastSyncedAt: nowIso };
}

export async function fetchRemoteProfileByUsername(
  rawUsername: string,
): Promise<RemoteProfileRecord | null> {
  const cfg = await getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) return null;
  const clean = normalizeUsername(rawUsername);
  if (!clean) return null;

  const token = await getSetting(SUPABASE_TOKEN_KEY);
  const resp = await fetch(
    `${cfg.url}/rest/v1/profiles?username=eq.${encodeURIComponent(clean)}&select=*&limit=1`,
    {
      headers: buildRestHeaders(cfg.anonKey, token),
    },
  );
  if (!resp.ok) return null;
  const rows = (await resp.json()) as RemoteProfileRecord[];
  return rows[0] ?? null;
}
