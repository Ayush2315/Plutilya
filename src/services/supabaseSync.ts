import Constants from 'expo-constants';
import type * as SQLite from 'expo-sqlite';
import { openPlutilyaDb } from '../db/dbClient';
import type { UserAccount } from '../db/authRepo';
import { addFriend } from '../db/groupsRepo';
import { getSetting, setSetting } from '../db/settingsRepo';
import { getMyTrustReport } from '../db/splitsRepo';
import type { SplitSettlementStatus } from '../types/models';
import { normalizeUsername } from '../utils/authValidation';
import {
  filterNewRemoteExpenses,
  makeLocalSyncId,
  sanitizeSupabaseUrl,
  type RemoteExpenseRecord,
} from '../utils/syncUtils';

const DEFAULT_SUPABASE_URL = 'https://ycjvajblfielbnmryweg.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_dCBW_gDaKCQuazKCUIuaWw_ZN1JGt2y';

export const SUPABASE_URL_KEY = 'supabase_url';
export const SUPABASE_ANON_KEY = 'supabase_anon_key';
export const SUPABASE_TOKEN_KEY = 'supabase_access_token';
export const SUPABASE_REFRESH_TOKEN_KEY = 'supabase_refresh_token';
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

interface RemotePeerSplitRecord {
  id: string;
  expense_sync_id: string;
  creator_id: string;
  participant_id: string | null;
  participant_label: string;
  share_amount: number;
  direction: 'owed_to_me' | 'i_owe';
  settlement_status: SplitSettlementStatus;
  is_immutable: boolean;
  claimed_paid_at: string | null;
  settled_at: string | null;
  updated_at: string;
}

let activeSyncUser: UserAccount | null = null;
let bgSyncTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight: Promise<{ pushed: number; pulled: number; lastSyncedAt: string }> | null =
  null;

export function setActiveSyncUser(user: UserAccount | null): void {
  activeSyncUser = user;
}

export function scheduleBackgroundSync(
  userOverride?: UserAccount | null,
  delayMs = 1400,
): void {
  if (userOverride !== undefined) activeSyncUser = userOverride;
  if (bgSyncTimer) clearTimeout(bgSyncTimer);
  bgSyncTimer = setTimeout(() => {
    bgSyncTimer = null;
    void runQuietSync();
  }, delayMs);
}

async function runQuietSync(): Promise<void> {
  try {
    const cfg = await getSupabaseConfig();
    if (!cfg.hasCloudSession || !cfg.autoSync) return;
    await syncWithSupabase(activeSyncUser);
  } catch {
    // Background sync stays silent when offline
  }
}

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  return openPlutilyaDb();
}

function getExtraConfig(): { supabaseUrl?: string; supabaseAnonKey?: string } {
  const extra = Constants.expoConfig?.extra as
    | { supabaseUrl?: string; supabaseAnonKey?: string }
    | undefined;
  return extra ?? {};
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

  const extra = getExtraConfig();
  const envUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? null;
  const envKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? null;
  const hasCloudSession = Boolean(token && cloudUserId);

  return {
    url: savedUrl || envUrl || extra.supabaseUrl || DEFAULT_SUPABASE_URL,
    anonKey: savedKey || envKey || extra.supabaseAnonKey || DEFAULT_SUPABASE_ANON_KEY,
    cloudUserId,
    hasCloudSession,
    lastSyncedAt,
    autoSync: autoSync === null ? hasCloudSession : autoSync === 'true',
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
  if (candidate && (token || candidate.startsWith('eyJ'))) {
    headers.Authorization = `Bearer ${candidate}`;
  }
  return headers;
}

export async function saveCloudTokens(
  accessToken: string,
  cloudUserId: string,
  refreshToken?: string | null,
): Promise<void> {
  await setSetting(SUPABASE_TOKEN_KEY, accessToken);
  await setSetting(SUPABASE_USER_ID_KEY, cloudUserId);
  if (refreshToken) {
    await setSetting(SUPABASE_REFRESH_TOKEN_KEY, refreshToken);
  }
  const existingAuto = await getSetting(SUPABASE_AUTO_SYNC_KEY);
  if (existingAuto === null) {
    await setSetting(SUPABASE_AUTO_SYNC_KEY, 'true');
  }
}

async function refreshCloudToken(cfg: SupabaseConfigState): Promise<string | null> {
  if (!cfg.url || !cfg.anonKey) return null;
  const refresh = await getSetting(SUPABASE_REFRESH_TOKEN_KEY);
  if (!refresh) return null;

  const resp = await fetch(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ refresh_token: refresh }),
  });
  if (!resp.ok) return null;
  const data = (await resp.json()) as {
    access_token?: string;
    refresh_token?: string;
    user?: { id?: string };
  };
  if (!data.access_token || !data.user?.id) return null;
  await saveCloudTokens(data.access_token, data.user.id, data.refresh_token);
  return data.access_token;
}

async function cloudAuthedFetch(
  input: string,
  cfg: SupabaseConfigState,
  tokenRef: { token: string },
  init: RequestInit = {},
): Promise<Response> {
  const makeHeaders = (t: string): Record<string, string> => ({
    ...(init.headers as Record<string, string> | undefined),
    apikey: cfg.anonKey ?? '',
    Authorization: `Bearer ${t}`,
  });

  let resp = await fetch(input, { ...init, headers: makeHeaders(tokenRef.token) });
  if (resp.status === 401) {
    const refreshed = await refreshCloudToken(cfg);
    if (refreshed) {
      tokenRef.token = refreshed;
      resp = await fetch(input, { ...init, headers: makeHeaders(refreshed) });
    }
  }
  return resp;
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
    const rpcResp = await fetch(`${cfg.url}/rest/v1/rpc/is_username_available`, {
      method: 'POST',
      headers: {
        ...buildRestHeaders(cfg.anonKey, token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ candidate: clean }),
    });
    if (rpcResp.ok) {
      const avail = (await rpcResp.json()) as boolean;
      if (typeof avail === 'boolean') return avail;
    }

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

export async function searchRemoteProfiles(
  rawQuery: string,
): Promise<RemoteProfileRecord[]> {
  const cfg = await getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) return [];
  const clean = rawQuery.trim().replace(/^@+/, '').replace(/[^a-zA-Z0-9_ ]/g, '');
  if (!clean) return [];

  const token = await getSetting(SUPABASE_TOKEN_KEY);
  const pattern = `*${clean}*`;
  const url =
    `${cfg.url}/rest/v1/profiles?select=*` +
    `&or=(username.ilike.${encodeURIComponent(pattern)},display_name.ilike.${encodeURIComponent(pattern)})` +
    `&limit=8`;
  const resp = await fetch(url, { headers: buildRestHeaders(cfg.anonKey, token) });
  if (!resp.ok) return [];
  return (await resp.json()) as RemoteProfileRecord[];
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
      : 'plutilya://auth-callback';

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
      email_redirect_to: redirectTo,
    }),
  });

  const data = (await resp.json()) as {
    access_token?: string;
    refresh_token?: string;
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

  if (Array.isArray(data.user?.identities) && data.user.identities.length === 0) {
    throw new Error('An account with this email already exists. Please sign in.');
  }

  if (data.access_token) {
    await saveCloudTokens(data.access_token, userId, data.refresh_token);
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
    refresh_token?: string;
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
  await saveCloudTokens(token, userId, data.refresh_token);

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
  await pushProfileToCloud(cfg, { token }, cfg.cloudUserId, localUser);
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
    refresh_token?: string;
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

  await saveCloudTokens(data.access_token, data.user.id, data.refresh_token);

  if (params.localUser) {
    await pushProfileToCloud(cfg, { token: data.access_token }, data.user.id, params.localUser);
  }

  return { cloudUserId: data.user.id };
}

export async function signOutCloudAccount(): Promise<void> {
  await setSetting(SUPABASE_TOKEN_KEY, '');
  await setSetting(SUPABASE_REFRESH_TOKEN_KEY, '');
  await setSetting(SUPABASE_USER_ID_KEY, '');
}

async function pushProfileToCloud(
  cfg: SupabaseConfigState,
  tokenRef: { token: string },
  cloudUserId: string,
  localUser: UserAccount,
): Promise<void> {
  if (!cfg.url || !cfg.anonKey) return;
  const trust = await getMyTrustReport();
  await cloudAuthedFetch(`${cfg.url}/rest/v1/profiles`, cfg, tokenRef, {
    method: 'POST',
    headers: {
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

function deterministicSplitUuid(seed: string): string {
  const hash32 = (s: string, init: number) => {
    let h = init >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };
  const h1 = hash32(`a:${seed}`, 0x811c9dc5);
  const h2 = hash32(`b:${seed}`, 0x9e3779b1);
  const h3 = hash32(`c:${seed}`, 0x85ebca6b);
  const h4 = hash32(`d:${seed}`, 0xc2b2ae35);
  const hex = `${h1}${h2}${h3}${h4}`;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function refreshLinkedFriendProfiles(
  db: SQLite.SQLiteDatabase,
  cfg: SupabaseConfigState,
  tokenRef: { token: string },
): Promise<void> {
  const unlinked = await db.getAllAsync<{ id: number; username: string | null }>(
    `SELECT id, username FROM friends WHERE username IS NOT NULL AND cloud_user_id IS NULL`,
  );
  for (const f of unlinked) {
    if (!f.username) continue;
    const remote = await fetchRemoteProfileByUsername(f.username);
    if (remote) {
      await db.runAsync(
        `UPDATE friends
         SET cloud_user_id = ?, payment_qr_uri = COALESCE(?, payment_qr_uri),
             avatar_url = COALESCE(?, avatar_url), bio = COALESCE(?, bio),
             phone_number = COALESCE(?, phone_number), is_public = ?
         WHERE id = ?`,
        [
          remote.id,
          remote.payment_qr_uri,
          remote.avatar_url,
          remote.bio,
          remote.phone_number,
          remote.is_public ? 1 : 0,
          f.id,
        ],
      );
    }
  }

  const linked = await db.getAllAsync<{ cloud_user_id: string }>(
    `SELECT DISTINCT cloud_user_id FROM friends WHERE cloud_user_id IS NOT NULL`,
  );
  if (linked.length === 0 || !cfg.url) return;
  const ids = linked.map((r) => `"${r.cloud_user_id}"`).join(',');
  const resp = await cloudAuthedFetch(
    `${cfg.url}/rest/v1/profiles?id=in.(${ids})&select=*`,
    cfg,
    tokenRef,
  );
  if (!resp.ok) return;
  const profiles = (await resp.json()) as RemoteProfileRecord[];
  for (const p of profiles) {
    await db.runAsync(
      `UPDATE friends
       SET username = ?, payment_qr_uri = COALESCE(?, payment_qr_uri),
           avatar_url = COALESCE(?, avatar_url), bio = COALESCE(?, bio),
           phone_number = COALESCE(?, phone_number), is_public = ?
       WHERE cloud_user_id = ?`,
      [
        p.username,
        p.payment_qr_uri,
        p.avatar_url,
        p.bio,
        p.phone_number,
        p.is_public ? 1 : 0,
        p.id,
      ],
    );
  }
}

async function syncPeerSplitsWithCloud(
  db: SQLite.SQLiteDatabase,
  cfg: SupabaseConfigState,
  tokenRef: { token: string },
  cloudUserId: string,
): Promise<number> {
  if (!cfg.url) return 0;

  // A. Push creator-owned splits to peer_splits
  const localSplits = await db.getAllAsync<{
    expense_id: number;
    sync_id: string;
    is_immutable: number;
    friend_id: number;
    friend_name: string;
    friend_username: string | null;
    friend_cloud_id: string | null;
    total_share: number;
    direction: 'owed_to_me' | 'i_owe';
    settlement_status: SplitSettlementStatus;
    claimed_paid_at: string | null;
    settled_at: string | null;
  }>(
    `SELECT e.id AS expense_id, e.sync_id, COALESCE(e.is_immutable, 0) AS is_immutable,
            s.friend_id, f.name AS friend_name, f.username AS friend_username,
            f.cloud_user_id AS friend_cloud_id,
            ROUND(SUM(s.share_amount), 2) AS total_share,
            MAX(COALESCE(s.direction, 'owed_to_me')) AS direction,
            CASE
              WHEN MIN(s.is_settled) = 1 THEN 'paid'
              WHEN MAX(CASE WHEN s.settlement_status = 'pending_confirmation' THEN 1 ELSE 0 END) = 1 THEN 'pending_confirmation'
              ELSE 'unpaid'
            END AS settlement_status,
            MAX(s.claimed_paid_at) AS claimed_paid_at,
            MAX(s.settled_at) AS settled_at
     FROM item_splits s
     INNER JOIN expense_items ei ON ei.id = s.expense_item_id
     INNER JOIN expenses e ON e.id = ei.expense_id
     INNER JOIN friends f ON f.id = s.friend_id
     WHERE e.sync_id IS NOT NULL
       AND (e.remote_creator_id IS NULL OR e.remote_creator_id = ?)
     GROUP BY e.id, s.friend_id`,
    [cloudUserId],
  );

  if (localSplits.length > 0) {
    const splitPayload = localSplits.map((row) => {
      const splitUuid = deterministicSplitUuid(
        `${row.sync_id}|${cloudUserId}|${row.friend_cloud_id || `f_${row.friend_id}`}`,
      );
      return {
        id: splitUuid,
        expense_sync_id: row.sync_id,
        creator_id: cloudUserId,
        participant_id: row.friend_cloud_id || null,
        participant_label: row.friend_username
          ? `${row.friend_name} (@${row.friend_username})`
          : row.friend_name,
        share_amount: row.total_share,
        direction: row.direction,
        settlement_status: row.settlement_status,
        is_immutable: row.is_immutable === 1,
        claimed_paid_at: row.claimed_paid_at
          ? row.claimed_paid_at.includes('T')
            ? row.claimed_paid_at
            : `${row.claimed_paid_at.replace(' ', 'T')}Z`
          : null,
        settled_at: row.settled_at
          ? row.settled_at.includes('T')
            ? row.settled_at
            : `${row.settled_at.replace(' ', 'T')}Z`
          : null,
        updated_at: new Date().toISOString(),
      };
    });

    await cloudAuthedFetch(`${cfg.url}/rest/v1/peer_splits`, cfg, tokenRef, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify(splitPayload),
    });

    for (let i = 0; i < localSplits.length; i++) {
      await db.runAsync(
        `UPDATE item_splits
         SET remote_split_id = ?
         WHERE friend_id = ?
           AND expense_item_id IN (SELECT id FROM expense_items WHERE expense_id = ?)`,
        [splitPayload[i].id, localSplits[i].friend_id, localSplits[i].expense_id],
      );
    }
  }

  // B. Push participant-claimed "pending_confirmation" on shared splits received from friends
  const localClaims = await db.getAllAsync<{
    remote_split_id: string;
    claimed_paid_at: string | null;
  }>(
    `SELECT DISTINCT remote_split_id, claimed_paid_at
     FROM item_splits
     WHERE remote_split_id IS NOT NULL
       AND settlement_status = 'pending_confirmation'`,
  );
  for (const claim of localClaims) {
    await cloudAuthedFetch(
      `${cfg.url}/rest/v1/peer_splits?id=eq.${encodeURIComponent(claim.remote_split_id)}`,
      cfg,
      tokenRef,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          settlement_status: 'pending_confirmation',
          claimed_paid_at: claim.claimed_paid_at
            ? claim.claimed_paid_at.includes('T')
              ? claim.claimed_paid_at
              : `${claim.claimed_paid_at.replace(' ', 'T')}Z`
            : new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      },
    ).catch(() => {});
  }

  // C. Pull all peer_splits where I am creator or participant
  const pullSplitsResp = await cloudAuthedFetch(
    `${cfg.url}/rest/v1/peer_splits?or=(creator_id.eq.${encodeURIComponent(cloudUserId)},participant_id.eq.${encodeURIComponent(cloudUserId)})&order=updated_at.desc&limit=200`,
    cfg,
    tokenRef,
  );
  if (!pullSplitsResp.ok) return 0;

  const remoteSplits = (await pullSplitsResp.json()) as RemotePeerSplitRecord[];
  const receivedSplits = remoteSplits.filter(
    (ps) => ps.participant_id === cloudUserId && ps.creator_id !== cloudUserId,
  );
  const creatorClaims = remoteSplits.filter(
    (ps) => ps.creator_id === cloudUserId && ps.settlement_status === 'pending_confirmation',
  );

  for (const cc of creatorClaims) {
    await db.runAsync(
      `UPDATE item_splits
       SET settlement_status = 'pending_confirmation',
           claimed_paid_at = COALESCE(?, claimed_paid_at)
       WHERE remote_split_id = ? AND is_settled = 0`,
      [cc.claimed_paid_at, cc.id],
    );
  }

  if (receivedSplits.length === 0) return 0;

  // Lookup creator profiles & parent expenses (where readable by RLS)
  const creatorIds = Array.from(new Set(receivedSplits.map((r) => r.creator_id)));
  const creatorMap = new Map<string, RemoteProfileRecord>();
  if (creatorIds.length > 0) {
    const profResp = await cloudAuthedFetch(
      `${cfg.url}/rest/v1/profiles?id=in.(${creatorIds.map((id) => `"${id}"`).join(',')})&select=*`,
      cfg,
      tokenRef,
    );
    if (profResp.ok) {
      for (const p of (await profResp.json()) as RemoteProfileRecord[]) {
        creatorMap.set(p.id, p);
      }
    }
  }

  const syncIds = Array.from(new Set(receivedSplits.map((r) => r.expense_sync_id)));
  const expenseMap = new Map<string, RemoteExpenseRecord>();
  if (syncIds.length > 0) {
    const expResp = await cloudAuthedFetch(
      `${cfg.url}/rest/v1/expenses?sync_id=in.(${syncIds.map((s) => `"${s}"`).join(',')})&select=*`,
      cfg,
      tokenRef,
    );
    if (expResp.ok) {
      for (const e of (await expResp.json()) as RemoteExpenseRecord[]) {
        expenseMap.set(e.sync_id, e);
      }
    }
  }

  let syncedReceivedCount = 0;
  for (const ps of receivedSplits) {
    const creatorProf = creatorMap.get(ps.creator_id);
    const friendDisplay =
      creatorProf?.display_name ||
      (creatorProf?.username ? `@${creatorProf.username}` : 'Friend');
    const creatorFriendId = await addFriend(friendDisplay, creatorProf?.phone_number ?? undefined, {
      username: creatorProf?.username ?? null,
      cloud_user_id: ps.creator_id,
      payment_qr_uri: creatorProf?.payment_qr_uri ?? null,
      avatar_url: creatorProf?.avatar_url ?? null,
      bio: creatorProf?.bio ?? null,
      is_public: creatorProf?.is_public ?? true,
    });

    const parentExp = expenseMap.get(ps.expense_sync_id);
    const localExpRows = await db.getAllAsync<{ id: number }>(
      `SELECT id FROM expenses WHERE sync_id = ? LIMIT 1`,
      [ps.expense_sync_id],
    );

    let localExpenseId: number;
    const merchant =
      parentExp?.merchant ||
      `Shared by ${creatorProf?.username ? `@${creatorProf.username}` : friendDisplay}`;
    const totalAmount = parentExp?.amount ?? ps.share_amount;
    const category = parentExp?.category ?? 'other';
    const paymentState = parentExp?.payment_state ?? 'paid';
    const ts = parentExp?.timestamp ?? ps.updated_at;

    if (localExpRows[0]) {
      localExpenseId = localExpRows[0].id;
      await db.runAsync(
        `UPDATE expenses
         SET amount = ?, merchant = ?, payment_state = ?, is_immutable = ?,
             paid_by_friend_id = ?, remote_creator_id = ?
         WHERE id = ?`,
        [
          totalAmount,
          merchant,
          paymentState,
          ps.is_immutable ? 1 : 0,
          creatorFriendId,
          ps.creator_id,
          localExpenseId,
        ],
      );
    } else {
      const ins = await db.runAsync(
        `INSERT INTO expenses
           (amount, merchant, app_name, category, source, timestamp, notes,
            paid_by_friend_id, payment_state, created_by_user_id, is_immutable,
            sync_id, synced_at, remote_creator_id)
         VALUES (?, ?, ?, ?, 'manual', ?, ?, ?, ?, NULL, ?, ?, datetime('now'), ?)`,
        [
          totalAmount,
          merchant,
          parentExp?.app_name ?? null,
          category,
          ts,
          parentExp?.notes ?? null,
          creatorFriendId,
          paymentState,
          ps.is_immutable ? 1 : 0,
          ps.expense_sync_id,
          ps.creator_id,
        ],
      );
      localExpenseId = ins.lastInsertRowId;
      syncedReceivedCount += 1;
    }

    let items = await db.getAllAsync<{ id: number }>(
      `SELECT id FROM expense_items WHERE expense_id = ? LIMIT 1`,
      [localExpenseId],
    );
    let itemId = items[0]?.id;
    if (!itemId) {
      const itemIns = await db.runAsync(
        `INSERT INTO expense_items (expense_id, item_name, unit_price, quantity) VALUES (?, ?, ?, 1)`,
        [localExpenseId, merchant, totalAmount],
      );
      itemId = itemIns.lastInsertRowId;
    }

    const invertedDirection = ps.direction === 'owed_to_me' ? 'i_owe' : 'owed_to_me';
    const isSettled = ps.settlement_status === 'paid' ? 1 : 0;
    const existingSplit = await db.getAllAsync<{ id: number }>(
      `SELECT id FROM item_splits WHERE remote_split_id = ? LIMIT 1`,
      [ps.id],
    );
    if (existingSplit[0]) {
      await db.runAsync(
        `UPDATE item_splits
         SET share_amount = ?, direction = ?, is_settled = ?, settlement_status = ?,
             claimed_paid_at = ?, settled_at = ?
         WHERE id = ?`,
        [
          ps.share_amount,
          invertedDirection,
          isSettled,
          ps.settlement_status,
          ps.claimed_paid_at,
          ps.settled_at,
          existingSplit[0].id,
        ],
      );
    } else {
      await db.runAsync(
        `INSERT INTO item_splits
           (expense_item_id, friend_id, share_quantity, share_amount, is_settled,
            settlement_status, claimed_paid_at, settled_at, direction, created_at, remote_split_id)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, datetime('now'), ?)`,
        [
          itemId,
          creatorFriendId,
          ps.share_amount,
          isSettled,
          ps.settlement_status,
          ps.claimed_paid_at,
          ps.settled_at,
          invertedDirection,
          ps.id,
        ],
      );
    }
  }

  return syncedReceivedCount;
}

export async function syncWithSupabase(
  localUser?: UserAccount | null,
): Promise<{ pushed: number; pulled: number; lastSyncedAt: string }> {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    const cfg = await getSupabaseConfig();
    if (!cfg.url || !cfg.anonKey) {
      throw new Error('Supabase URL and Anon Key are required.');
    }
    const token = await getSetting(SUPABASE_TOKEN_KEY);
    if (!token || !cfg.cloudUserId) {
      throw new Error('Sign in to Cloud Sync in Settings first.');
    }

    const tokenRef = { token };
    const db = await getDb();
    const userPrefix = cfg.cloudUserId.slice(0, 8);

    // 1. Ensure globally unique sync_id on local creator expenses
    const missingIds = await db.getAllAsync<{ id: number; timestamp: string }>(
      `SELECT id, timestamp FROM expenses WHERE sync_id IS NULL`,
    );
    for (const row of missingIds) {
      await db.runAsync(`UPDATE expenses SET sync_id = ? WHERE id = ?`, [
        `${makeLocalSyncId(row.id, row.timestamp)}_${userPrefix}`,
        row.id,
      ]);
    }

    // 2. Push unsynced local creator expenses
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
       WHERE synced_at IS NULL
         AND (remote_creator_id IS NULL OR remote_creator_id = ?)`,
      [cfg.cloudUserId],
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

      const pushResp = await cloudAuthedFetch(`${cfg.url}/rest/v1/expenses`, cfg, tokenRef, {
        method: 'POST',
        headers: {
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

    // 3. Pull own remote expenses & deduplicate by sync_id
    const pullResp = await cloudAuthedFetch(
      `${cfg.url}/rest/v1/expenses?created_by=eq.${encodeURIComponent(cfg.cloudUserId)}&select=*&order=timestamp.desc&limit=200`,
      cfg,
      tokenRef,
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

    // 4. Refresh cloud friends & sync peer splits bidirectionally
    await refreshLinkedFriendProfiles(db, cfg, tokenRef);
    const peerPulled = await syncPeerSplitsWithCloud(db, cfg, tokenRef, cfg.cloudUserId);

    // 5. Sync own profile & Trust Score
    if (localUser) {
      await pushProfileToCloud(cfg, tokenRef, cfg.cloudUserId, localUser);
    }

    const nowIso = new Date().toISOString();
    await setSetting(SUPABASE_LAST_SYNC_KEY, nowIso);
    return { pushed, pulled: toInsert.length + peerPulled, lastSyncedAt: nowIso };
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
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
