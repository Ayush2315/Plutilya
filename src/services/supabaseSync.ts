import Constants from 'expo-constants';
import type * as SQLite from 'expo-sqlite';
import { isLedgerSelected, ledgerName, openPlutilyaDb } from '../db/dbClient';
import { getAuthSessionState, type UserAccount } from '../db/authRepo';
import { openLedgerWorkspace } from '../db/ledgerWorkspace';
import { writeLedgerReceipt, type ItemInput } from '../db/itemsRepo';
import { expenseEditSnapshot, replaceLocalExpense, saveLocalExpenseDetails, type ExpenseDraft } from '../db/expenseEditRepo';
import { applyItemPaymentStatus, itemPaymentApproval, needsItemApproval, updateLocalItemPayment, type CloudItemPayment, type ItemPaymentAction, type ItemPaymentRole } from '../db/itemPaymentsRepo';
import { notifyActivityChanged, recordActivityEvent, updateActivityActionState } from '../db/activityRepo';
import {
  addFriend,
  setFriendConnectionStatus,
} from '../db/groupsRepo';
import { getSetting, getSettings, setSetting } from '../db/settingsRepo';
import {
  getMyTrustReport,
  respondToIncomingSplitLocal,
} from '../db/splitsRepo';
import type { Expense, SplitApprovalStatus, SplitSettlementStatus } from '../types/models';
import { createSalt, normalizeIndianMobile, normalizeUsername } from '../utils/authValidation';
import { parseUtcTimestamp, toSqliteUtc } from '../utils/dateUtils';
import {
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
  approval_status?: SplitApprovalStatus;
  is_immutable: boolean;
  claimed_paid_at: string | null;
  settled_at: string | null;
  updated_at: string;
}

interface RemoteFriendRequestRecord {
  id: string;
  requester_id: string;
  recipient_id: string;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
  updated_at: string;
}

interface RemoteGroupInviteRecord {
  id: string;
  group_sync_id: string;
  group_name: string;
  inviter_id: string;
  invitee_id: string;
  member_labels: string | null;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
  updated_at: string;
}

let activeSyncUser: UserAccount | null = null;
let bgSyncTimer: ReturnType<typeof setTimeout> | null = null;
type SyncResult = { pushed: number; pulled: number; lastSyncedAt: string };
const syncInFlight = new Map<number, Promise<SyncResult>>();
const syncFailures = new Map<number, string>();
const syncListeners = new Set<() => void>();

export function onSyncChanged(listener: () => void): () => void {
  syncListeners.add(listener);
  return () => { syncListeners.delete(listener); };
}

function notifySyncChanged(): void {
  for (const listener of syncListeners) listener();
}

export async function getLedgerSyncStatus(userId: number) {
  const db = await openLedgerWorkspace(userId);
  const [pending, last] = await Promise.all([
    db.getFirstAsync<{ total: number }>(`SELECT
      (SELECT COUNT(*) FROM expenses WHERE remote_creator_id IS NULL AND created_by_user_id = ?
        AND (synced_at IS NULL OR receipt_synced = 0))
      + (SELECT COUNT(*) FROM expense_deletions WHERE synced = 0)
      + (SELECT count(DISTINCT i.expense_id) FROM item_splits s
         JOIN expense_items i ON i.id = s.expense_item_id JOIN friends f ON f.id = s.friend_id
         WHERE s.item_payment_id IS NULL AND (
           s.settlement_revision IS NOT NULL AND (s.remote_split_id IS NOT NULL OR f.cloud_user_id IS NOT NULL)
           OR s.remote_split_id IS NULL AND f.cloud_user_id IS NOT NULL))
      + (SELECT count(DISTINCT i.expense_id) FROM expense_item_payments p
         JOIN expense_items i ON i.id = p.expense_item_id JOIN expenses e ON e.id = i.expense_id
         WHERE p.cloud_id IS NULL AND e.remote_creator_id IS NULL AND e.created_by_user_id = ?1) AS total`, [userId]),
    db.getFirstAsync<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'last_cloud_sync'`),
  ]);
  return {
    phase: syncInFlight.has(userId) ? 'syncing' as const : syncFailures.has(userId) ? 'error' as const : 'idle' as const,
    queued: (pending?.total ?? 0) > 0,
    lastSuccess: last?.value ?? null,
    error: syncFailures.get(userId) ?? null,
  };
}
let syncRequestedAgain = false;
let lastSyncAttempt: { cloudUserId: string; startedAt: number } | null = null;
const FOREGROUND_REFRESH_GAP_MS = 30_000;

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
    if (!cfg.hasCloudSession || !cfg.autoSync || activeSyncUser?.cloud_user_id !== cfg.cloudUserId) return;
    if (syncInFlight.has(activeSyncUser.id)) {
      syncRequestedAgain = true;
      return;
    }
    await syncWithSupabase();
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
  const {
    [SUPABASE_URL_KEY]: savedUrl,
    [SUPABASE_ANON_KEY]: savedKey,
    [SUPABASE_TOKEN_KEY]: token,
    [SUPABASE_USER_ID_KEY]: cloudUserId,
    [SUPABASE_LAST_SYNC_KEY]: lastSyncedAt,
    [SUPABASE_AUTO_SYNC_KEY]: autoSync,
  } = await getSettings(
    SUPABASE_URL_KEY, SUPABASE_ANON_KEY, SUPABASE_TOKEN_KEY,
    SUPABASE_USER_ID_KEY, SUPABASE_LAST_SYNC_KEY, SUPABASE_AUTO_SYNC_KEY,
  );

  const extra = getExtraConfig();
  const envUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? null;
  const envKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? null;
  const staging = process.env.EXPO_PUBLIC_PLUTILYA_STAGING === '1';
  const hasCloudSession = Boolean(token && cloudUserId);

  return {
    url: staging ? (envUrl === DEFAULT_SUPABASE_URL ? null : envUrl)
      : savedUrl || envUrl || extra.supabaseUrl || DEFAULT_SUPABASE_URL,
    anonKey: staging ? envKey : savedKey || envKey || extra.supabaseAnonKey || DEFAULT_SUPABASE_ANON_KEY,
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
  await setSetting(SUPABASE_REFRESH_TOKEN_KEY, refreshToken ?? '');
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
  if (!data.access_token || data.user?.id !== cfg.cloudUserId) return null;
  const current = await getSupabaseConfig();
  if (current.cloudUserId !== cfg.cloudUserId) return null;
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

async function* readCloudChanges<T extends { id: string; updated_at: string }>(
  db: SQLite.SQLiteDatabase,
  cfg: SupabaseConfigState,
  tokenRef: { token: string },
  table: 'peer_splits' | 'peer_item_payments' | 'friend_requests' | 'group_invites',
  filters: Record<string, string>,
): AsyncGenerator<T[]> {
  const pageSize = 100;
  const key = `cloud_checkpoint_${table}`;
  const saved = await db.getFirstAsync<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [key]);
  const checkpoint = saved ? JSON.parse(saved.value) as { time: string; reconciledAt: number } : null;
  const fullRefresh = !checkpoint || Date.now() - checkpoint.reconciledAt >= 86_400_000;
  const params = new URLSearchParams({ ...filters, order: 'updated_at.asc,id.asc', limit: String(pageSize) });
  if (!fullRefresh && checkpoint?.time) {
    // Replay a short overlap for peer writes from concurrent owners. A daily
    // reconciliation also covers long-running transactions and older clients.
    params.set('updated_at', `gte.${new Date(Date.parse(checkpoint.time) - 60_000).toISOString()}`);
  }
  let latestTime = checkpoint?.time ?? '';
  while (true) {
    const response = await cloudAuthedFetch(`${cfg.url}/rest/v1/${table}?${params}`, cfg, tokenRef);
    if (table === 'peer_item_payments' && response.status === 404) {
      const error = await response.json().catch(() => null);
      if (error?.code === 'PGRST205' || error?.code === '42P01') return;
    }
    if (!response.ok) throw new Error(`Could not sync ${table.replaceAll('_', ' ')} (HTTP ${response.status}).`);
    const rows = (await response.json()) as T[];
    if (rows.length === 0) break;
    yield rows;
    const last = rows[rows.length - 1];
    if (last.updated_at > latestTime) latestTime = last.updated_at;
    if (rows.length < pageSize) break;
    params.set('and', `(or(updated_at.gt.${last.updated_at},and(updated_at.eq.${last.updated_at},id.gt.${last.id})))`);
  }
  await db.runAsync(
    `INSERT INTO app_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, JSON.stringify({ time: latestTime, reconciledAt: fullRefresh ? Date.now() : checkpoint?.reconciledAt })],
  );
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
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const token = await getSetting(SUPABASE_TOKEN_KEY);
  if (!cfg.url || !cfg.anonKey || !token) throw new Error('Sign in to search for friends.');
  const resp = await cloudAuthedFetch(
    `${cfg.url}/rest/v1/rpc/find_users_by_phone_or_username`,
    cfg,
    { token },
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ search_term: trimmed }),
    },
  );
  if (!resp.ok) throw new Error('Friend search is unavailable. Please try again.');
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
  const phone = normalizeIndianMobile(params.phoneNumber ?? '');
  if (params.phoneNumber?.trim() && !phone) throw new Error('Enter a valid Indian mobile number.');

  const avail = await isRemoteUsernameAvailable(params.username);
  if (!avail) {
    throw new Error(`@${normalizeUsername(params.username)} is already taken.`);
  }

  const redirectTo =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : `${process.env.EXPO_PUBLIC_PLUTILYA_STAGING === '1' ? 'plutilya-beta' : 'plutilya'}://auth-callback`;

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
        phone_number: phone,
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
  if (localUser.cloud_user_id !== cfg.cloudUserId) throw new Error('Sign in to sync your profile.');
  await pushProfileToCloud(cfg, { token }, cfg.cloudUserId, localUser);
}

export async function readOwnCloudProfile(
  cloudUserId: string,
  accessToken: string,
): Promise<RemoteProfileRecord | null> {
  const cfg = await getSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) throw new Error('Cloud sign-in is unavailable.');
  const response = await fetch(
    `${cfg.url}/rest/v1/profiles?id=eq.${encodeURIComponent(cloudUserId)}&limit=1`,
    { headers: buildRestHeaders(cfg.anonKey, accessToken) },
  );
  if (!response.ok) throw new Error('Could not load your cloud profile. Please try again.');
  const rows = (await response.json()) as RemoteProfileRecord[];
  return rows[0] ?? null;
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
  const trust = await getMyTrustReport(await openLedgerWorkspace(localUser.id));
  const response = await cloudAuthedFetch(`${cfg.url}/rest/v1/profiles`, cfg, tokenRef, {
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
  if (!response.ok) {
    const error = await response.json().catch(() => ({})) as { code?: string; message?: string };
    if (error.code === '23505' || error.code === '22023') {
      throw new Error(error.message ?? 'This username or mobile number is already in use.');
    }
    throw new Error('Could not save your cloud profile. Please try again.');
  }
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

function itemPaymentPayload(row: {
  expense_sync_id: string; line_index: number; payer_friend_id: number | null; debtor_friend_id: number | null;
  payer_cloud: string | null; debtor_cloud: string | null; payer_label: string; debtor_label: string;
  share_quantity: number; share_amount: number;
}, actor: string) {
  const payer = row.payer_friend_id === null ? actor : row.payer_cloud;
  const debtor = row.debtor_friend_id === null ? actor : row.debtor_cloud;
  const payerRef = payer ?? `offline_${row.payer_friend_id}`;
  const debtorRef = debtor ?? `offline_${row.debtor_friend_id}`;
  return {
    id: deterministicSplitUuid(`item|${row.expense_sync_id}|${row.line_index}|${payerRef}|${debtorRef}`),
    expense_sync_id: row.expense_sync_id, creator_id: actor, line_index: row.line_index,
    payer_id: payer, debtor_id: debtor, payer_ref: payerRef, debtor_ref: debtorRef,
    payer_label: row.payer_label, debtor_label: row.debtor_label,
    share_quantity: row.share_quantity, share_amount: row.share_amount,
  };
}

export async function commitExpenseEdit(expense: Expense, draft: ExpenseDraft, financial: boolean, revisionKey: string) {
  const { user } = await getAuthSessionState();
  const ownerId = user?.id ?? null;
  if (expense.remote_creator_id || (expense.created_by_user_id ?? null) !== ownerId || !isLedgerSelected(ledgerName(ownerId))) {
    throw new Error('Only the receipt creator can edit it.');
  }
  if (!user?.cloud_user_id) return financial
    ? replaceLocalExpense(expense, draft, revisionKey)
    : saveLocalExpenseDetails(expense, ownerId, draft.details);

  const [cfg, token, db] = await Promise.all([getSupabaseConfig(), getSetting(SUPABASE_TOKEN_KEY), openLedgerWorkspace(user.id)]);
  if (!cfg.url || !token || cfg.cloudUserId !== user.cloud_user_id) throw new Error('Sign in again before editing this receipt.');
  const existing = await db.getFirstAsync<{ sync_id: string | null; synced_at: string | null }>('SELECT sync_id, synced_at FROM expenses WHERE id = ?', [expense.id]);
  if (existing && !existing.synced_at) await syncWithSupabase();
  const receiptKey = (await db.getFirstAsync<{ sync_id: string | null }>('SELECT sync_id FROM expenses WHERE id = ?', [expense.id]))?.sync_id
    ?? expense.sync_id;
  if (!receiptKey) throw new Error('This receipt is waiting for its first sync. Try again when you are connected.');

  const { merchant, category, app_name, notes } = draft.details;
  const body: Record<string, unknown> = { receipt_key: receiptKey, expected: expenseEditSnapshot(expense), details: { merchant, category, app_name, notes } };
  if (financial) {
    const actor = user.cloud_user_id;
    const partyIds = new Set<number>();
    for (const p of draft.itemPayments ?? []) {
      if (p.payer_friend_id !== null) partyIds.add(p.payer_friend_id);
      if (p.debtor_friend_id !== null) partyIds.add(p.debtor_friend_id);
    }
    for (const p of draft.splitLines ?? []) partyIds.add(p.friend_id);
    const friends = partyIds.size === 0 ? [] : await db.getAllAsync<{ id: number; name: string; username: string | null; cloud_user_id: string | null }>(
      `SELECT id, name, username, cloud_user_id FROM friends WHERE connection_status = 'accepted' AND id IN (${[...partyIds].map(() => '?').join(',')})`,
      [...partyIds],
    );
    if (friends.length !== partyIds.size) throw new Error('An item participant is no longer available. Reopen the receipt and review the split.');
    const contacts = new Map(friends.map((friend) => [friend.id, friend]));
    body.replacement = { ...draft.details, sync_id: revisionKey, items: draft.items, payment_state: draft.details.payment_state ?? 'paid' };
    body.item_payments = draft.itemPayments?.map((p) => itemPaymentPayload({
      ...p, expense_sync_id: revisionKey, line_index: p.item_index,
      payer_cloud: p.payer_friend_id === null ? null : contacts.get(p.payer_friend_id)?.cloud_user_id ?? null,
      debtor_cloud: p.debtor_friend_id === null ? null : contacts.get(p.debtor_friend_id)?.cloud_user_id ?? null,
    }, actor)) ?? [];
    body.bill_shares = draft.splitLines?.map((p) => {
      const friend = contacts.get(p.friend_id)!;
      return {
        id: deterministicSplitUuid(`${revisionKey}|${actor}|${friend.cloud_user_id || `f_${friend.id}`}`),
        participant_id: friend.cloud_user_id,
        participant_label: friend.username ? `${friend.name} (@${friend.username})` : friend.name,
        direction: p.direction, share_amount: p.share_amount,
      };
    }) ?? [];
  }
  const response = await cloudAuthedFetch(`${cfg.url}/rest/v1/rpc/edit_ledger_receipt`, cfg, { token }, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null) as { code?: string; message?: string } | null;
    if (error?.code === 'PGRST202') throw new Error('Editing is waiting for the shared receipt database update.');
    throw new Error(error?.message || 'Could not save the receipt. Check your connection and try again.');
  }
  if (!isLedgerSelected(ledgerName(user.id))) throw new Error('The receipt was saved. Switch back to its account to open it.');
  if (!financial) return saveLocalExpenseDetails(expense, user.id, draft.details);

  const readRevision = () => db.getFirstAsync<{ id: number }>('SELECT id FROM expenses WHERE sync_id = ?', [revisionKey]);
  const loaded = await readRevision();
  if (loaded) return loaded.id;
  try {
    return await replaceLocalExpense(expense, draft, revisionKey);
  } catch {
    await syncWithSupabase().catch(() => {});
    const updated = await readRevision();
    if (updated) return updated.id;
    throw new Error('The receipt was saved, but this device is still syncing it. Retry to open the updated receipt.');
  }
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
  const profiles = await fetchProfilesMap(cfg, tokenRef, linked.map((r) => r.cloud_user_id));
  for (const { cloud_user_id } of linked) {
    const p = profiles.get(cloud_user_id);
    await db.runAsync(
      `UPDATE friends
       SET username = COALESCE(?, username), payment_qr_uri = ?,
           avatar_url = ?, bio = ?, phone_number = NULL, is_public = ?
       WHERE cloud_user_id = ?`,
      [
        p?.username ?? null,
        p?.payment_qr_uri ?? null,
        p?.avatar_url ?? null,
        p?.bio ?? null,
        p?.is_public ? 1 : 0,
        cloud_user_id,
      ],
    );
  }
}

async function syncPeerSplitsWithCloud(
  db: SQLite.SQLiteDatabase,
  cfg: SupabaseConfigState,
  tokenRef: { token: string },
  cloudUserId: string,
  localUserId: number,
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
  }>(
    `SELECT e.id AS expense_id, e.sync_id, COALESCE(e.is_immutable, 0) AS is_immutable,
            s.friend_id, f.name AS friend_name, f.username AS friend_username,
            f.cloud_user_id AS friend_cloud_id,
            ROUND(SUM(s.share_amount), 2) AS total_share,
            MAX(COALESCE(s.direction, 'owed_to_me')) AS direction
     FROM item_splits s
     INNER JOIN expense_items ei ON ei.id = s.expense_item_id
     INNER JOIN expenses e ON e.id = ei.expense_id
     INNER JOIN friends f ON f.id = s.friend_id
     WHERE e.sync_id IS NOT NULL AND s.item_payment_id IS NULL
       AND e.remote_creator_id IS NULL
       AND e.created_by_user_id = ?
       AND (f.cloud_user_id IS NULL OR (f.connection_status = 'accepted' AND f.remote_request_id IS NOT NULL))
     GROUP BY e.id, s.friend_id
     HAVING MAX(s.remote_split_id) IS NULL`,
    [localUserId],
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
        approval_status: row.friend_cloud_id ? 'pending' : 'accepted',
        is_immutable: row.is_immutable === 1,
        updated_at: new Date().toISOString(),
      };
    });

    const pushSplits = await cloudAuthedFetch(`${cfg.url}/rest/v1/peer_splits`, cfg, tokenRef, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify(splitPayload),
    });
    if (!pushSplits.ok) throw new Error(`Could not sync shared expenses (HTTP ${pushSplits.status}).`);

    for (let i = 0; i < localSplits.length; i++) {
      await db.runAsync(
        `UPDATE item_splits
         SET remote_split_id = ?
         WHERE friend_id = ? AND item_payment_id IS NULL
           AND expense_item_id IN (SELECT id FROM expense_items WHERE expense_id = ?)`,
        [splitPayload[i].id, localSplits[i].friend_id, localSplits[i].expense_id],
      );
    }
  }

  // Push explicit local settlement changes. A routine sync must not overwrite a newer
  // claim or settlement from another device with an older cached value.
  const changes = await db.getAllAsync<{
    remote_split_id: string;
    settlement_revision: string;
    settlement_status: SplitSettlementStatus;
    settled_at: string | null;
    received: number;
  }>(
    `SELECT DISTINCT s.remote_split_id, s.settlement_revision, s.settlement_status, s.settled_at,
                     (e.remote_creator_id IS NOT NULL) AS received
     FROM item_splits s
     JOIN expense_items ei ON ei.id = s.expense_item_id
     JOIN expenses e ON e.id = ei.expense_id
     WHERE s.remote_split_id IS NOT NULL AND s.settlement_revision IS NOT NULL
       AND e.created_by_user_id = ? AND s.item_payment_id IS NULL`,
    [localUserId],
  );
  const rejected: { id: string; revision: string; status: number }[] = [];
  for (const change of changes) {
    const filter = new URLSearchParams({
      id: `eq.${change.remote_split_id}`,
      [change.received ? 'participant_id' : 'creator_id']: `eq.${cloudUserId}`,
    });
    if (change.received) {
      filter.set('approval_status', 'eq.accepted');
      filter.set('settlement_status', 'in.(unpaid,pending_confirmation)');
      filter.set('direction', 'eq.owed_to_me');
      filter.set('is_immutable', 'eq.false');
    }
    const status = change.settlement_status;
    const response = await cloudAuthedFetch(
      `${cfg.url}/rest/v1/peer_splits?${filter}`,
      cfg,
      tokenRef,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change.received
          ? { settlement_status: 'pending_confirmation' }
          : {
            settlement_status: status,
            settled_at: change.settled_at?.includes('T')
              ? change.settled_at
              : change.settled_at && `${change.settled_at.replace(' ', 'T')}Z`,
            claimed_paid_at: status === 'pending_confirmation' ? new Date().toISOString() : null,
          }),
      },
    );
    if (!response.ok) {
      rejected.push({ id: change.remote_split_id, revision: change.settlement_revision, status: response.status });
      continue;
    }
    await db.runAsync(
      `UPDATE item_splits SET settlement_revision = NULL
       WHERE remote_split_id = ? AND settlement_revision = ?`,
      [change.remote_split_id, change.settlement_revision],
    );
  }

  let pulled = 0;
  const filters = { or: `(creator_id.eq.${cloudUserId},participant_id.eq.${cloudUserId})` };
  for await (const page of readCloudChanges<RemotePeerSplitRecord>(db, cfg, tokenRef, 'peer_splits', filters)) {
    pulled += await applyPeerSplitPage(db, cfg, tokenRef, cloudUserId, localUserId, page);
  }
  for (const change of rejected) {
    const pending = await db.getFirstAsync(
      'SELECT 1 FROM item_splits WHERE remote_split_id = ? AND settlement_revision = ?',
      [change.id, change.revision],
    );
    if (pending) throw new Error(`Could not sync settlement (HTTP ${change.status}).`);
  }
  return pulled;
}

async function applyPeerSplitPage(
  db: SQLite.SQLiteDatabase,
  cfg: SupabaseConfigState,
  tokenRef: { token: string },
  cloudUserId: string,
  localUserId: number,
  remoteSplits: RemotePeerSplitRecord[],
): Promise<number> {
  const receivedSplits = remoteSplits.filter(
    (ps) => ps.participant_id === cloudUserId && ps.creator_id !== cloudUserId,
  );
  const ownedSplits = remoteSplits.filter((ps) => ps.creator_id === cloudUserId);

  for (const split of ownedSplits) {
    await db.runAsync(
      `UPDATE item_splits
       SET approval_status = ?, settlement_status = ?, is_settled = ?,
           claimed_paid_at = ?, settled_at = ?
       WHERE remote_split_id = ? AND settlement_revision IS NULL`,
      [
        split.approval_status ?? 'pending',
        split.settlement_status,
        split.settlement_status === 'paid' ? 1 : 0,
        split.claimed_paid_at,
        split.settled_at,
        split.id,
      ],
    );
    const present = await db.getFirstAsync('SELECT 1 FROM item_splits WHERE remote_split_id = ?', [split.id]);
    if (present) continue;
    const expense = await db.getFirstAsync<{ id: number; amount: number; merchant: string }>(
      'SELECT id, amount, merchant FROM expenses WHERE sync_id = ? AND remote_creator_id IS NULL',
      [split.expense_sync_id],
    );
    if (!expense) continue;
    const friend = split.participant_id
      ? await db.getFirstAsync<{ id: number }>('SELECT id FROM friends WHERE cloud_user_id = ?', [split.participant_id])
      : await db.getFirstAsync<{ id: number }>('SELECT id FROM friends WHERE cloud_user_id IS NULL AND name = ?', [split.participant_label]);
    const friendId = friend?.id ?? await addFriend(split.participant_label, undefined, {
      cloud_user_id: split.participant_id,
    }, db);
    let item = await db.getFirstAsync<{ id: number }>(
      'SELECT id FROM expense_items WHERE expense_id = ? AND is_summary = 1', [expense.id],
    );
    if (!item) {
      const result = await db.runAsync(
        'INSERT INTO expense_items (expense_id, item_name, unit_price, quantity, is_summary) VALUES (?, ?, ?, 1, 1)',
        [expense.id, expense.merchant, expense.amount],
      );
      item = { id: result.lastInsertRowId };
    }
    await db.runAsync(
      `INSERT INTO item_splits (expense_item_id, friend_id, share_quantity, share_amount, is_settled,
        settlement_status, approval_status, claimed_paid_at, settled_at, direction, created_at, remote_split_id)
       SELECT ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?
       WHERE NOT EXISTS (SELECT 1 FROM item_splits WHERE remote_split_id = ?)`,
      [
        item.id, friendId, split.share_amount, split.settlement_status === 'paid' ? 1 : 0,
        split.settlement_status, split.approval_status ?? 'pending', split.claimed_paid_at,
        split.settled_at, split.direction, split.id, split.id,
      ],
    );
  }

  if (receivedSplits.length === 0) return 0;

  // Lookup creator profiles & parent expenses (where readable by RLS)
  const creatorMap = await fetchProfilesMap(cfg, tokenRef, receivedSplits.map((r) => r.creator_id));

  const syncIds = Array.from(new Set(receivedSplits.map((r) => r.expense_sync_id)));
  const expenseMap = new Map<string, RemoteExpenseRecord>();
  const receiptItems = await readSharedReceiptItems(cfg, tokenRef, syncIds);
  if (syncIds.length > 0) {
    const expResp = await cloudAuthedFetch(
      `${cfg.url}/rest/v1/expenses?sync_id=in.(${syncIds.map((s) => `"${s}"`).join(',')})&select=*`,
      cfg,
      tokenRef,
    );
    if (!expResp.ok) throw new Error('Could not refresh shared bill details.');
    for (const e of (await expResp.json()) as RemoteExpenseRecord[]) {
      expenseMap.set(e.sync_id, e);
    }
  }

  let syncedReceivedCount = 0;
  for (const ps of receivedSplits) {
    const parentExp = expenseMap.get(ps.expense_sync_id);
    if (parentExp?.deleted_at) {
      await db.runAsync('DELETE FROM expenses WHERE sync_id = ? AND remote_creator_id = ?', [
        ps.expense_sync_id, ps.creator_id,
      ]);
      await updateActivityActionState(`split_${ps.id}`, 'none', db);
      await recordActivityEvent({
        remoteId: `withdrawn_${ps.id}`,
        eventType: 'settlement',
        title: 'Shared bill withdrawn',
        body: 'The creator removed the bill. Your share was removed from your balances.',
      }, db);
      continue;
    }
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
      is_public: creatorProf?.is_public ?? false,
    }, db);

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
    const ts = toSqliteUtc(parseUtcTimestamp(parentExp?.timestamp ?? ps.updated_at));

    if (localExpRows[0]) {
      localExpenseId = localExpRows[0].id;
      await db.runAsync(
        `UPDATE expenses
         SET amount = ?, merchant = ?, payment_state = ?, is_immutable = ?,
             paid_by_friend_id = ?, remote_creator_id = ?, created_by_user_id = ?,
             timestamp = coalesce(?, timestamp), category = coalesce(?, category), app_name = coalesce(?, app_name)
         WHERE id = ?`,
        [
          totalAmount,
          merchant,
          paymentState,
          ps.is_immutable ? 1 : 0,
          creatorFriendId,
          ps.creator_id,
          localUserId,
          parentExp?.timestamp ? ts : null,
          parentExp?.category ?? null,
          parentExp?.app_name ?? null,
          localExpenseId,
        ],
      );
    } else {
      const ins = await db.runAsync(
        `INSERT INTO expenses
           (amount, merchant, app_name, category, source, timestamp, notes,
            paid_by_friend_id, payment_state, created_by_user_id, is_immutable,
            sync_id, synced_at, remote_creator_id)
         VALUES (?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)`,
        [
          totalAmount,
          merchant,
          parentExp?.app_name ?? null,
          category,
          ts,
          null,
          creatorFriendId,
          paymentState,
          localUserId,
          ps.is_immutable ? 1 : 0,
          ps.expense_sync_id,
          ps.creator_id,
        ],
      );
      localExpenseId = ins.lastInsertRowId;
      syncedReceivedCount += 1;
    }

    const publishedItems = receiptItems.get(ps.expense_sync_id);
    if (publishedItems?.length) await db.runAsync("INSERT INTO ledger_operations(kind, payload) VALUES ('refresh_receipt', ?)", [
      JSON.stringify({ sync_id: ps.expense_sync_id, items: publishedItems }),
    ]);
    const items = await db.getAllAsync<{ id: number }>(
      `SELECT id FROM expense_items WHERE expense_id = ? AND is_summary = 1 LIMIT 1`,
      [localExpenseId],
    );
    let itemId = items[0]?.id;
    if (!itemId) {
      const itemIns = await db.runAsync(
        `INSERT INTO expense_items (expense_id, item_name, unit_price, quantity, is_summary) VALUES (?, ?, ?, 1, 1)`,
        [localExpenseId, merchant, totalAmount],
      );
      itemId = itemIns.lastInsertRowId;
    }

    const invertedDirection = ps.direction === 'owed_to_me' ? 'i_owe' : 'owed_to_me';
    const isSettled = ps.settlement_status === 'paid' ? 1 : 0;
    const remoteApproval: SplitApprovalStatus = ps.approval_status ?? 'pending';
    const existingSplit = await db.getAllAsync<{ id: number }>(
      `SELECT id FROM item_splits WHERE remote_split_id = ? LIMIT 1`,
      [ps.id],
    );
    if (existingSplit[0]) {
      await db.runAsync(
        `UPDATE item_splits
         SET share_amount = ?, direction = ?, is_settled = ?, settlement_status = ?,
             approval_status = ?, claimed_paid_at = ?, settled_at = ?
         WHERE id = ? AND settlement_revision IS NULL`,
        [
          ps.share_amount,
          invertedDirection,
          isSettled,
          ps.settlement_status,
          remoteApproval,
          ps.claimed_paid_at,
          ps.settled_at,
          existingSplit[0].id,
        ],
      );
    } else {
      await db.runAsync(
        `INSERT INTO item_splits
           (expense_item_id, friend_id, share_quantity, share_amount, is_settled,
            settlement_status, approval_status, claimed_paid_at, settled_at, direction, created_at, remote_split_id)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)`,
        [
          itemId,
          creatorFriendId,
          ps.share_amount,
          isSettled,
          ps.settlement_status,
          remoteApproval,
          ps.claimed_paid_at,
          ps.settled_at,
          invertedDirection,
          ps.id,
        ],
      );
    }

    const creatorHandle = creatorProf?.username ? `@${creatorProf.username}` : friendDisplay;
    await recordActivityEvent({
      remoteId: `split_${ps.id}`,
      eventType: 'expense_toward_you',
      title: `${creatorHandle} split "${merchant}"`,
      body: `Your share: ₹${Number(ps.share_amount).toFixed(2)} (${ps.is_immutable ? 'Immutable' : 'Nettable'})`,
      actorLabel: creatorHandle,
      relatedId: `${localExpenseId}|${ps.id}`,
      actionState:
        remoteApproval === 'accepted'
          ? 'accepted'
          : remoteApproval === 'declined'
            ? 'declined'
            : 'pending',
    }, db);
  }

  return syncedReceivedCount;
}

async function readSharedReceiptItems(cfg: SupabaseConfigState, tokenRef: { token: string }, refs: string[]) {
  const params = new URLSearchParams({ expense_sync_id: `in.(${refs.map((id) => `"${id}"`).join(',')})`, select: 'expense_sync_id,items' });
  const result = await cloudAuthedFetch(`${cfg.url}/rest/v1/expense_receipts?${params}`, cfg, tokenRef);
  if (!result.ok) throw new Error('Could not download the shared receipt items.');
  const rows = await result.json() as { expense_sync_id: string; items: ItemInput[] }[];
  return new Map(rows.map((row) => [row.expense_sync_id, row.items]));
}

async function syncItemPayments(
  db: SQLite.SQLiteDatabase, cfg: SupabaseConfigState, tokenRef: { token: string }, actor: string, localUserId: number,
) {
  const unlinked = await db.getAllAsync<{
    id: number; expense_sync_id: string; line_index: number; payer_friend_id: number | null; debtor_friend_id: number | null;
    payer_label: string; debtor_label: string; payer_cloud: string | null; debtor_cloud: string | null;
    share_quantity: number; share_amount: number; settlement_status: SplitSettlementStatus;
  }>(`SELECT p.*, e.sync_id AS expense_sync_id, i.line_index, p.payer_cloud_id AS payer_cloud,
    p.debtor_cloud_id AS debtor_cloud
    FROM expense_item_payments p JOIN expense_items i ON i.id = p.expense_item_id
    JOIN expenses e ON e.id = i.expense_id
    WHERE p.cloud_id IS NULL AND e.remote_creator_id IS NULL AND e.created_by_user_id = ?
    ORDER BY p.id`, [localUserId]);

  for (let offset = 0; offset < unlinked.length; offset += 100) {
    const rows = unlinked.slice(offset, offset + 100);
    const payload = rows.map((row) => itemPaymentPayload(row, actor));
    const response = await cloudAuthedFetch(`${cfg.url}/rest/v1/peer_item_payments`, cfg, tokenRef, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates' },
      body: JSON.stringify(payload),
    });
    if (response.status === 404) throw new Error('Itemized receipts are saved here and are waiting for the shared receipt database update.');
    if (!response.ok) throw new Error(`Could not share receipt items (HTTP ${response.status}).`);
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      const record = payload[index];
      if (record.payer_ref !== record.debtor_ref && row.settlement_status !== 'unpaid') {
        const action = row.settlement_status === 'paid' ? 'confirm' : 'claim';
        await callItemRpc(cfg, tokenRef, 'update_item_payment', { payment_id: record.id, action });
      }
      await db.runAsync('UPDATE expense_item_payments SET cloud_id = ?, payer_online = ? WHERE id = ? AND cloud_id IS NULL', [
        record.id, Number(record.payer_id !== null), row.id,
      ]);
    }
  }
  let pulled = 0;
  const filters = { or: `(creator_id.eq.${actor},payer_id.eq.${actor},debtor_id.eq.${actor})` };
  for await (const page of readCloudChanges<CloudItemPayment>(db, cfg, tokenRef, 'peer_item_payments', filters)) {
    pulled += await applyItemPaymentPage(db, cfg, tokenRef, actor, localUserId, page);
  }
  return pulled;
}

async function getItemCounterparty(
  db: SQLite.SQLiteDatabase, owner: string, cloudId: string | null, ref: string, label: string,
) {
  if (cloudId) {
    const existing = await db.getFirstAsync<{ id: number }>('SELECT id FROM friends WHERE cloud_user_id = ?', [cloudId]);
    return existing?.id ?? addFriend(label, undefined, { cloud_user_id: cloudId, connection_status: 'group_only', is_public: false }, db);
  }
  const existing = await db.getFirstAsync<{ friend_id: number }>(
    'SELECT friend_id FROM receipt_offline_contacts WHERE creator_id = ? AND contact_ref = ?', [owner, ref],
  );
  if (existing) return existing.friend_id;
  const id = await addFriend(label, undefined, { connection_status: 'group_only', is_public: false }, db);
  await db.runAsync('INSERT OR IGNORE INTO receipt_offline_contacts (creator_id, contact_ref, friend_id) VALUES (?, ?, ?)', [owner, ref, id]);
  return id;
}

async function applyItemPaymentPage(
  db: SQLite.SQLiteDatabase, cfg: SupabaseConfigState, tokenRef: { token: string },
  actor: string, localUserId: number, entries: CloudItemPayment[],
) {
  const receipts = new Map<string, CloudItemPayment[]>();
  for (const line of entries) {
    const current = receipts.get(line.expense_sync_id);
    if (current) current.push(line);
    else receipts.set(line.expense_sync_id, [line]);
  }
  const refs = [...receipts.keys()];
  const params = new URLSearchParams({ sync_id: `in.(${refs.map((id) => `"${id}"`).join(',')})` });
  const [parentResponse, receiptItems] = await Promise.all([
    cloudAuthedFetch(`${cfg.url}/rest/v1/expenses?${params}`, cfg, tokenRef),
    readSharedReceiptItems(cfg, tokenRef, refs),
  ]);
  if (!parentResponse.ok) throw new Error('Could not download the itemized bills.');
  const parents = await parentResponse.json() as RemoteExpenseRecord[];
  let pulled = 0;
  for (const parent of parents) {
    const lines = receipts.get(parent.sync_id) ?? [];
    const owner = lines[0]?.creator_id;
    if (!owner) continue;
    if (parent.deleted_at) {
      const exp = await db.getFirstAsync<{ id: number }>('SELECT id FROM expenses WHERE sync_id = ?', [parent.sync_id]);
      if (exp) await db.runAsync('DELETE FROM expenses WHERE id = ? AND remote_creator_id IS NOT NULL', [exp.id]);
      await updateActivityActionState(`items_${parent.sync_id}`, 'none', db);
      continue;
    }

    const items = receiptItems.get(parent.sync_id);
    let exp = await db.getFirstAsync<{ id: number }>('SELECT id FROM expenses WHERE sync_id = ?', [parent.sync_id]);
    if (!exp && items?.length && owner !== actor) {
      await db.runAsync(`INSERT OR IGNORE INTO expenses (sync_id, remote_creator_id, created_by_user_id,
        amount, merchant, category, app_name, source, timestamp, payment_state, is_immutable)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`, [parent.sync_id, owner, localUserId,
        parent.amount, parent.merchant, parent.category, parent.app_name,
        toSqliteUtc(parseUtcTimestamp(parent.timestamp)), parent.payment_state, Number(parent.is_immutable)]);
      exp = await db.getFirstAsync<{ id: number }>('SELECT id FROM expenses WHERE sync_id = ?', [parent.sync_id]);
      if (exp) pulled++;
    }
    if (!exp) continue;
    if (owner !== actor) await db.runAsync('UPDATE expenses SET merchant = ?, category = ?, app_name = ? WHERE id = ?', [
      parent.merchant, parent.category, parent.app_name, exp.id,
    ]);
    if (items?.length) await db.runAsync("INSERT INTO ledger_operations(kind, payload) VALUES ('refresh_receipt', ?)", [
      JSON.stringify({ sync_id: parent.sync_id, items }),
    ]);
    const positions = await db.getAllAsync<{ id: number; line_index: number; item_name: string }>(
      'SELECT id, line_index, item_name FROM expense_items WHERE expense_id = ? AND line_index IS NOT NULL', [exp.id],
    );
    const byPosition = new Map(positions.map((item) => [item.line_index, item]));
    const friendIds = new Map<string, number>();
    for (const line of lines) {
      const item = byPosition.get(line.line_index);
      if (!item) continue;
      const existing = await db.getFirstAsync('SELECT 1 FROM expense_item_payments WHERE cloud_id = ?', [line.id]);
      if (existing) {
        await applyItemPaymentStatus(db, line, actor);
      } else {
        const payer = line.payer_id === actor;
        const debtor = line.debtor_id === actor;
        const role: ItemPaymentRole = payer && debtor ? 'self' : payer ? 'payer' : debtor ? 'debtor' : 'observer';
        let counterpart: number | null = null;
        if (role === 'payer' || role === 'debtor') {
          const [id, ref, label] = payer
            ? [line.debtor_id, line.debtor_ref, line.debtor_label] : [line.payer_id, line.payer_ref, line.payer_label];
          counterpart = friendIds.get(ref) ?? await getItemCounterparty(db, owner, id, ref, label);
          friendIds.set(ref, counterpart);
        }
        await db.runAsync(`INSERT OR IGNORE INTO expense_item_payments (cloud_id, expense_item_id, counterparty_id,
          payer_label, debtor_label, share_quantity, share_amount, your_role, self_paid, approval_status, needs_response, settlement_status,
          can_confirm, offline_debtor, payer_online, claimed_paid_at, settled_at, query_text, query_reply, cloud_updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [line.id, item.id, counterpart,
          line.payer_label, line.debtor_label, line.share_quantity, line.share_amount, role, Number(line.payer_ref === line.debtor_ref), itemPaymentApproval(line),
          Number(needsItemApproval(line, actor)), line.settlement_status, Number(payer || (owner === actor && line.payer_id === null)),
          Number(line.debtor_id === null), Number(line.payer_id !== null), line.claimed_paid_at, line.settled_at, line.query_text, line.query_reply, line.updated_at]);
      }

      const asked = line.payer_id === actor && line.query_text && !line.query_reply;
      const answered = line.debtor_id === actor && line.query_reply;
      if (asked || answered) await recordActivityEvent({
        remoteId: `item_query_${line.id}_${asked ? 'asked' : 'answered'}`, eventType: 'settlement', urgent: true,
        title: asked ? `${line.debtor_label} asked about ${item.item_name}` : `${line.payer_label} replied about ${item.item_name}`,
        body: asked ? line.query_text! : line.query_reply!, relatedId: String(exp.id), actionState: 'none',
      }, db);
    }
    if (owner === actor) {
      await db.runAsync(`UPDATE expenses SET personal_share = (SELECT coalesce(sum(round(p.share_amount * 100)), 0) / 100.0
        FROM expense_item_payments p JOIN expense_items i ON i.id = p.expense_item_id
        WHERE i.expense_id = expenses.id AND p.your_role IN ('debtor','self'))
        WHERE id = ? AND EXISTS (SELECT 1 FROM expense_item_payments p JOIN expense_items i ON i.id = p.expense_item_id WHERE i.expense_id = expenses.id)`, [exp.id]);
    } else {
      const state = await db.getFirstAsync<{ pending: number; approved: number; declined: number }>(
        `SELECT max(p.needs_response) AS pending, max(p.approval_status = 'accepted') AS approved, max(p.approval_status = 'declined') AS declined
        FROM expense_item_payments p JOIN expense_items i ON i.id = p.expense_item_id WHERE i.expense_id = ?`, [exp.id],
      );
      if (state) await recordActivityEvent({
        remoteId: `items_${parent.sync_id}`, eventType: 'expense_toward_you',
        title: `Itemized bill · ${parent.merchant}`, body: 'Review your items and who paid for them.',
        relatedId: `${exp.id}|items_${parent.sync_id}`, actionState: state.pending ? 'pending' : state.approved ? 'accepted' : state.declined ? 'declined' : 'none',
      }, db);
    }
  }
  return pulled;
}

async function callItemRpc(cfg: SupabaseConfigState, tokenRef: { token: string }, rpc: string, body: object) {
  const response = await cloudAuthedFetch(`${cfg.url}/rest/v1/rpc/${rpc}`, cfg, tokenRef, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('Could not update the shared item. Check your connection and try again.');
  return await response.json() as CloudItemPayment[];
}

async function runItemRpc(rpc: string, body: object) {
  const cfg = await getSupabaseConfig();
  const token = await getSetting(SUPABASE_TOKEN_KEY);
  const { user } = await getAuthSessionState();
  if (!cfg.url || !cfg.cloudUserId || !token || !user || user.cloud_user_id !== cfg.cloudUserId || !isLedgerSelected(ledgerName(user.id))) {
    throw new Error('Sign in to update this shared item.');
  }
  const rows = await callItemRpc(cfg, { token }, rpc, body);
  if (!rows.length) throw new Error('This action is no longer available. Refresh the receipt to see its current status.');
  const db = await openLedgerWorkspace(user.id);
  for (const row of rows) await applyItemPaymentStatus(db, row, cfg.cloudUserId);
  notifySyncChanged();
  return db;
}

export async function changeItemPayment(id: number, action: ItemPaymentAction) {
  const db = await getDb();
  const row = await db.getFirstAsync<{ cloud_id: string | null }>('SELECT cloud_id FROM expense_item_payments WHERE id = ?', [id]);
  if (row?.cloud_id) await runItemRpc('update_item_payment', { payment_id: row.cloud_id, action });
  else await updateLocalItemPayment(id, action, db);
}

export async function sendItemPaymentQuery(id: number, text: string, reply: boolean) {
  const db = await getDb();
  const row = await db.getFirstAsync<{ cloud_id: string | null }>('SELECT cloud_id FROM expense_item_payments WHERE id = ?', [id]);
  if (!row?.cloud_id) throw new Error('Sync this receipt before sending a query.');
  await runItemRpc('send_item_payment_query', { payment_id: row.cloud_id, message: text.trim(), reply });
}

async function fetchProfilesMap(
  cfg: SupabaseConfigState,
  tokenRef: { token: string },
  ids: string[],
): Promise<Map<string, RemoteProfileRecord>> {
  const out = new Map<string, RemoteProfileRecord>();
  const uniq = Array.from(new Set(ids.filter(Boolean)));
  if (uniq.length === 0 || !cfg.url) return out;
  for (let offset = 0; offset < uniq.length; offset += 100) {
    const filter = new URLSearchParams({ id: `in.(${uniq.slice(offset, offset + 100).join(',')})` });
    const resp = await cloudAuthedFetch(
      `${cfg.url}/rest/v1/profile_directory?${filter}`, cfg, tokenRef,
    );
    if (!resp.ok) throw new Error(`Could not load friend profiles (HTTP ${resp.status}).`);
    for (const p of (await resp.json()) as RemoteProfileRecord[]) out.set(p.id, p);
  }
  return out;
}

async function syncSocialRequestsAndInvites(
  db: SQLite.SQLiteDatabase,
  cfg: SupabaseConfigState,
  tokenRef: { token: string },
  cloudUserId: string,
): Promise<void> {
  if (!cfg.url) return;

  const requestFilter = { or: `(requester_id.eq.${cloudUserId},recipient_id.eq.${cloudUserId})` };
  for await (const reqs of readCloudChanges<RemoteFriendRequestRecord>(db, cfg, tokenRef, 'friend_requests', requestFilter)) {
    const otherIds = reqs.map((r) =>
      r.requester_id === cloudUserId ? r.recipient_id : r.requester_id,
    );
    const profMap = await fetchProfilesMap(cfg, tokenRef, otherIds);

    for (const r of reqs) {
      const isIncoming = r.recipient_id === cloudUserId;
      const peerId = isIncoming ? r.requester_id : r.recipient_id;
      const peerProf = profMap.get(peerId);
      const displayName =
        peerProf?.display_name || (peerProf?.username ? `@${peerProf.username}` : 'Plutilya User');
      const handleLabel = peerProf?.username ? `@${peerProf.username}` : displayName;

      const connStatus =
        r.status === 'accepted'
          ? 'accepted'
          : r.status === 'declined'
            ? 'declined'
            : isIncoming
              ? 'pending_received'
              : 'pending_sent';

      const localFid = await addFriend(displayName, peerProf?.phone_number ?? undefined, {
        username: peerProf?.username ?? null,
        cloud_user_id: peerId,
        connection_status: connStatus,
        remote_request_id: r.id,
        payment_qr_uri: peerProf?.payment_qr_uri ?? null,
        avatar_url: peerProf?.avatar_url ?? null,
        bio: peerProf?.bio ?? null,
        is_public: peerProf?.is_public ?? false,
      }, db);

      if (isIncoming) {
        await recordActivityEvent({
          remoteId: `fr_${r.id}`,
          eventType: 'friend_request',
          title: `${handleLabel} wants to connect`,
          body:
            r.status === 'accepted'
              ? 'Approved · You can now split expenses together.'
              : r.status === 'declined'
                ? 'Request declined.'
                : 'Approve friend request to allow splitting together.',
          actorLabel: handleLabel,
          relatedId: `${r.id}|${localFid}`,
          actionState: r.status,
        }, db);
      }
    }
  }

  const inviteFilter = { invitee_id: `eq.${cloudUserId}` };
  for await (const invites of readCloudChanges<RemoteGroupInviteRecord>(db, cfg, tokenRef, 'group_invites', inviteFilter)) {
    const inviterIds = invites.map((i) => i.inviter_id);
    const inviterMap = await fetchProfilesMap(cfg, tokenRef, inviterIds);

    for (const inv of invites) {
      const inviterProf = inviterMap.get(inv.inviter_id);
      const actor = inviterProf?.username
        ? `@${inviterProf.username}`
        : inviterProf?.display_name || 'Friend';

      await recordActivityEvent({
        remoteId: `gi_${inv.id}`,
        eventType: 'group_invite',
        title: `${actor} invited you to "${inv.group_name}"`,
        body: inv.member_labels || 'Join to see this group in People.',
        actorLabel: actor,
        relatedId: `${inv.id}|${inv.group_sync_id}`,
        actionState: inv.status,
      }, db);
    }
  }
}

export async function sendFriendRequestToCloud(
  target: RemoteProfileRecord,
): Promise<number> {
  const db = await getDb();
  const cfg = await getSupabaseConfig();
  const token = await getSetting(SUPABASE_TOKEN_KEY);
  if (!cfg.url || !cfg.anonKey || !token || !cfg.cloudUserId ||
      activeSyncUser?.cloud_user_id !== cfg.cloudUserId) {
    throw new Error('Sign in with an account to send friend requests.');
  }
  if (target.id === cfg.cloudUserId) {
    throw new Error('You cannot send a friend request to yourself.');
  }

  const tokenRef = { token };
  const resp = await cloudAuthedFetch(`${cfg.url}/rest/v1/friend_requests?on_conflict=requester_id,recipient_id`, cfg, tokenRef, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Prefer: 'resolution=ignore-duplicates,return=representation',
    },
    body: JSON.stringify({
      requester_id: cfg.cloudUserId,
      recipient_id: target.id,
      status: 'pending',
      updated_at: new Date().toISOString(),
    }),
  });

  if (!resp.ok) {
    if (resp.status === 409) {
      await refreshSocialData(true);
      const existing = await db.getFirstAsync<{ id: number }>(
        'SELECT id FROM friends WHERE cloud_user_id = ? AND connection_status <> ?', [target.id, 'group_only'],
      );
      if (existing) return existing.id;
    }
    throw new Error(`Could not send friend request (${resp.status}).`);
  }
  const rows = (await resp.json()) as RemoteFriendRequestRecord[];
  if (!rows[0]) {
    await refreshSocialData(true);
    const existing = await db.getFirstAsync<{ id: number }>(
      'SELECT id FROM friends WHERE cloud_user_id = ?', [target.id],
    );
    if (existing) return existing.id;
    throw new Error('A request already exists for this account. Pull to refresh your Friends tab.');
  }

  const friendId = await addFriend(
    target.display_name || `@${target.username}`,
    target.phone_number ?? undefined,
    {
      username: target.username,
      cloud_user_id: target.id,
      connection_status: 'pending_sent',
      remote_request_id: rows[0].id,
      payment_qr_uri: target.payment_qr_uri,
      avatar_url: target.avatar_url,
      bio: target.bio,
      is_public: target.is_public,
    },
    db,
  );

  await recordActivityEvent({
    eventType: 'friend_approved',
    title: `Sent friend request to @${target.username}`,
    body: 'Waiting for their approval before splitting together.',
    actorLabel: `@${target.username}`,
    relatedId: String(friendId),
  }, db).catch(() => {});

  return friendId;
}

async function saveCloudDecision(
  table: 'friend_requests' | 'peer_splits' | 'group_invites',
  id: string,
  accept: boolean,
): Promise<'accepted' | 'declined'> {
  const cfg = await getSupabaseConfig();
  const token = await getSetting(SUPABASE_TOKEN_KEY);
  const session = await getAuthSessionState();
  if (!cfg.url || !cfg.anonKey || !token || !cfg.cloudUserId || !session.user ||
      session.user.cloud_user_id !== cfg.cloudUserId || !isLedgerSelected(ledgerName(session.user.id))) {
    throw new Error('Sign in to respond to this request.');
  }
  const status = accept ? 'accepted' : 'declined';
  const [field, recipient] = table === 'peer_splits'
    ? ['approval_status', 'participant_id']
    : ['status', table === 'friend_requests' ? 'recipient_id' : 'invitee_id'];
  const filter = new URLSearchParams({
    id: `eq.${id}`,
    [recipient]: `eq.${cfg.cloudUserId}`,
    [field]: `in.(pending,${status})`,
    select: field,
  });
  const response = await cloudAuthedFetch(
    `${cfg.url}/rest/v1/${table}?${filter}`, cfg, { token },
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify({ [field]: status, updated_at: new Date().toISOString() }),
    },
  );
  if (!response.ok) throw new Error('Could not save your response. Please try again.');
  const rows = (await response.json()) as Record<string, string>[];
  if (rows.length !== 1 || rows[0][field] !== status) {
    throw new Error('This request is no longer pending. Refresh to see its current status.');
  }
  return status;
}

export async function respondToFriendRequestInCloud(
  remoteRequestId: string,
  friendLocalId: number | null,
  accept: boolean,
): Promise<void> {
  const db = await getDb();
  const status = await saveCloudDecision('friend_requests', remoteRequestId, accept);

  if (friendLocalId != null) {
    await setFriendConnectionStatus(friendLocalId, status, db);
  } else {
    await db.runAsync(
      `UPDATE friends SET connection_status = ? WHERE remote_request_id = ?`,
      [status, remoteRequestId],
    );
  }
  await updateActivityActionState(`fr_${remoteRequestId}`, status, db);
  await recordActivityEvent({
    eventType: 'friend_approved',
    title: accept ? 'Friend request approved' : 'Friend request declined',
    body: accept ? 'You are now connected and can split expenses.' : 'Connection declined.',
  }, db).catch(() => {});
}

export async function respondToIncomingSplitInCloud(
  expenseId: number,
  remoteSplitId: string | null,
  approve: boolean,
): Promise<void> {
  if (!remoteSplitId) throw new Error('Refresh to load the shared expense before responding.');
  const db = await getDb();
  if (remoteSplitId.startsWith('items_')) {
    const expense = await db.getFirstAsync<{ sync_id: string }>('SELECT sync_id FROM expenses WHERE id = ?', [expenseId]);
    if (!expense?.sync_id || remoteSplitId !== `items_${expense.sync_id}`) throw new Error('Refresh to load the itemized receipt.');
    await runItemRpc('respond_to_itemized_receipt', { receipt_key: expense.sync_id, approve });
    await updateActivityActionState(remoteSplitId, approve ? 'accepted' : 'declined', db);
    return;
  }
  const status = await saveCloudDecision('peer_splits', remoteSplitId, approve);
  await respondToIncomingSplitLocal(expenseId, remoteSplitId, approve, db);
  await updateActivityActionState(`split_${remoteSplitId}`, status, db);
  await recordActivityEvent({
    eventType: 'settlement',
    title: approve ? 'Approved shared expense' : 'Declined shared expense',
    body: `Expense #${expenseId} ${approve ? 'added to your active dues' : 'excluded from your balances'}.`,
    relatedId: String(expenseId),
  }, db).catch(() => {});
}

type SharedGroup = {
  group_sync_id: string;
  group_name: string;
  owner_id: string;
  members: { id: string; name: string; status: 'pending' | 'accepted' | 'declined' }[];
};

type VersionedSharedGroup = SharedGroup & { revision: string };
type GroupRosterChanges = { groups: VersionedSharedGroup[]; removed: string[] };
const deltaUnavailable = new Set<string>();

async function refreshSharedGroups(
  db: SQLite.SQLiteDatabase, cfg: SupabaseConfigState, tokenRef: { token: string }, cloudUserId: string,
) {
  const versions = await db.getAllAsync<{ sync_id: string; revision: string }>(`SELECT sync_id, revision FROM group_roster_versions
    UNION ALL SELECT g.sync_id, '' FROM groups g WHERE g.remote_creator_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM group_roster_versions v WHERE v.sync_id = g.sync_id)`);
  const known = new Map(versions.map(({ sync_id, revision }) => [sync_id, revision]));
  const post = (name: string, body: object) => cloudAuthedFetch(`${cfg.url}/rest/v1/rpc/${name}`, cfg, tokenRef, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  let changes: GroupRosterChanges | undefined;
  if (cfg.url && !deltaUnavailable.has(cfg.url)) {
    const response = await post('read_shared_group_changes', { known: Object.fromEntries(known) });
    if (response.ok) {
      const result = (await response.json()) as GroupRosterChanges | null;
      if (result && Array.isArray(result.groups) && Array.isArray(result.removed)) changes = result;
    } else if (response.status !== 404) {
      throw new Error('Could not refresh shared groups.');
    }
    if (!changes) deltaUnavailable.add(cfg.url);
  }
  if (!changes) {
    const response = await post('read_shared_groups', {});
    if (!response.ok) throw new Error('Could not refresh shared groups.');
    const rows = (await response.json()) as SharedGroup[];
    const visible = new Set(rows.map(({ group_sync_id }) => group_sync_id));
    changes = {
      groups: rows.map((group) => ({
        ...group,
        revision: JSON.stringify([group.group_name, group.owner_id, [...group.members].sort((a, b) => a.id.localeCompare(b.id))]),
      })).filter(({ group_sync_id, revision }) => known.get(group_sync_id) !== revision),
      removed: [...known.keys()].filter((id) => !visible.has(id)),
    };
  }
  if (!changes.groups.length && !changes.removed.length) return false;
  await db.runAsync('INSERT INTO group_roster_batch(payload) VALUES (?)', [JSON.stringify({ ...changes, actor: cloudUserId })]);
  return true;
}

async function pushQueuedGroupInvites(
  db: SQLite.SQLiteDatabase, cfg: SupabaseConfigState, tokenRef: { token: string }, cloudUserId: string,
) {
  const queued = await db.getAllAsync<{
    group_id: number; friend_id: number; sync_id: string; name: string; invitee_id: string;
  }>(`SELECT g.id group_id, f.id friend_id, g.sync_id, g.name, f.cloud_user_id invitee_id
      FROM groups g JOIN group_members m ON m.group_id = g.id JOIN friends f ON f.id = m.friend_id
      WHERE g.remote_creator_id IS NULL AND g.sync_id IS NOT NULL AND m.invite_status = 'queued'
        AND f.connection_status = 'accepted' AND f.remote_request_id IS NOT NULL AND f.cloud_user_id IS NOT NULL`);
  if (!queued.length) return false;
  const response = await cloudAuthedFetch(
    `${cfg.url}/rest/v1/group_invites?on_conflict=group_sync_id,invitee_id`, cfg, tokenRef,
    { method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates' },
      body: JSON.stringify(queued.map(row => ({
        group_sync_id: row.sync_id, group_name: row.name, inviter_id: cloudUserId,
        invitee_id: row.invitee_id, status: 'pending',
      }))) },
  );
  if (!response.ok) throw new Error('Group invitations are saved here. Pull to refresh and retry sending.');
  await db.runAsync(`UPDATE group_members SET invite_status = 'pending' WHERE invite_status = 'queued'
    AND (group_id, friend_id) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))`,
  [JSON.stringify(queued.map(({ group_id, friend_id }) => [group_id, friend_id]))]);
  return true;
}

const socialRuns = new Map<number, Promise<void>>();
const lastSocialRefresh = new Map<number, number>();

async function syncSocial(
  db: SQLite.SQLiteDatabase, cfg: SupabaseConfigState, tokenRef: { token: string },
  userId: number, cloudUserId: string, force = false,
): Promise<void> {
  const running = socialRuns.get(userId);
  if (running) {
    await running;
    if (!force) return;
    const latest = socialRuns.get(userId);
    if (latest) return latest;
  }
  if (!force && Date.now() - (lastSocialRefresh.get(userId) ?? 0) < 4000) return;
  const job = (async () => {
    await syncSocialRequestsAndInvites(db, cfg, tokenRef, cloudUserId);
    const invitesSent = await pushQueuedGroupInvites(db, cfg, tokenRef, cloudUserId);
    const rosterChanged = await refreshSharedGroups(db, cfg, tokenRef, cloudUserId);
    lastSocialRefresh.set(userId, Date.now());
    if (invitesSent || rosterChanged) notifyActivityChanged();
  })().finally(() => { socialRuns.delete(userId); });
  socialRuns.set(userId, job);
  return job;
}

export async function refreshSocialData(force = false): Promise<void> {
  const user = activeSyncUser;
  if (!user?.cloud_user_id || !isLedgerSelected(ledgerName(user.id))) return;
  const cfg = await getSupabaseConfig();
  const token = await getSetting(SUPABASE_TOKEN_KEY);
  if (!cfg.url || !token || cfg.cloudUserId !== user.cloud_user_id) return;
  await syncSocial(await openLedgerWorkspace(user.id), cfg, { token }, user.id, user.cloud_user_id, force);
}

export async function respondToGroupInviteInCloud(inviteId: string, accept: boolean): Promise<void> {
  const db = await getDb();
  const status = await saveCloudDecision('group_invites', inviteId, accept);
  await updateActivityActionState(`gi_${inviteId}`, status, db);
  await refreshSocialData(true);
}

export async function getJoinedGroupId(groupSyncId?: string): Promise<number | undefined> {
  if (!groupSyncId) return undefined;
  const db = await getDb();
  const group = await db.getFirstAsync<{ id: number }>('SELECT id FROM groups WHERE sync_id = ?', [groupSyncId]);
  return group?.id;
}

export async function removeSharedGroupInvites(groupId: number, friendId?: number): Promise<void> {
  const db = await getDb();
  const group = await db.getFirstAsync<{ sync_id: string; remote_creator_id: string | null }>(
    'SELECT sync_id, remote_creator_id FROM groups WHERE id = ?', [groupId],
  );
  if (group?.remote_creator_id) throw new Error('Only the group owner can remove members.');
  if (!group?.sync_id) return;
  const members = await db.getAllAsync<{ cloud_user_id: string }>(`SELECT f.cloud_user_id
    FROM group_members gm JOIN friends f ON f.id = gm.friend_id
    WHERE gm.group_id = ? AND (? IS NULL OR f.id = ?) AND f.cloud_user_id IS NOT NULL`,
  [groupId, friendId ?? null, friendId ?? null]);
  if (!members.length) return;
  const cfg = await getSupabaseConfig();
  const token = await getSetting(SUPABASE_TOKEN_KEY);
  if (!cfg.url || !token || !cfg.cloudUserId || cfg.cloudUserId !== activeSyncUser?.cloud_user_id) {
    throw new Error('Sign in to update your shared group.');
  }
  const params = new URLSearchParams({ group_sync_id: `eq.${group.sync_id}`, inviter_id: `eq.${cfg.cloudUserId}` });
  if (friendId !== undefined) params.set('invitee_id', `eq.${members[0].cloud_user_id}`);
  const response = await cloudAuthedFetch(`${cfg.url}/rest/v1/group_invites?${params}`, cfg, { token }, { method: 'DELETE' });
  if (!response.ok) throw new Error('Could not update the group. Please try again.');
}

interface RemoteLedgerExpense extends RemoteExpenseRecord {
  id: string;
  updated_at: string;
  items: ItemInput[];
}

async function syncPersonalExpenses(
  db: SQLite.SQLiteDatabase,
  cfg: SupabaseConfigState,
  tokenRef: { token: string },
  localUserId: number,
): Promise<{ pushed: number; pulled: number }> {
  const unassigned = await db.getAllAsync<{ id: number }>(
    `SELECT id FROM expenses WHERE sync_id IS NULL AND remote_creator_id IS NULL AND created_by_user_id = ?`,
    [localUserId],
  );
  for (const { id } of unassigned) {
    await db.runAsync('UPDATE expenses SET sync_id = ? WHERE id = ? AND sync_id IS NULL', [`plu_${createSalt()}`, id]);
  }
  const deletions = await db.getAllAsync<{ sync_id: string }>('SELECT sync_id FROM expense_deletions WHERE synced = 0');
  for (let offset = 0; offset < deletions.length; offset += 50) {
    const batch = deletions.slice(offset, offset + 50);
    const response = await cloudAuthedFetch(`${cfg.url}/rest/v1/rpc/write_ledger_expenses`, cfg, tokenRef, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries: batch.map(({ sync_id }) => ({ sync_id, deleted: true })) }),
    });
    if (!response.ok) throw new Error(`Expense removal failed (HTTP ${response.status}).`);
    for (const { sync_id } of batch) {
      await db.runAsync('UPDATE expense_deletions SET synced = 1 WHERE sync_id = ?', [sync_id]);
    }
  }

  const expenses = await db.getAllAsync<RemoteExpenseRecord & { id: number }>(
    `SELECT * FROM expenses WHERE remote_creator_id IS NULL AND created_by_user_id = ?
      AND (synced_at IS NULL OR receipt_synced = 0)`,
    [localUserId],
  );
  for (let offset = 0; offset < expenses.length; offset += 50) {
    const batch = expenses.slice(offset, offset + 50);
    const items = await db.getAllAsync<ItemInput & { expense_id: number }>(
      `SELECT expense_id, item_name, unit_price, quantity, payer_label FROM expense_items
       WHERE is_summary = 0 AND expense_id IN (${batch.map(() => '?').join(', ')}) ORDER BY id`,
      batch.map(({ id }) => id),
    );
    const byExpense = new Map<number, ItemInput[]>();
    for (const { expense_id, ...line } of items) {
      const lines = byExpense.get(expense_id);
      if (lines) lines.push(line);
      else byExpense.set(expense_id, [line]);
    }
    const entries = batch.map(({ id, sync_id, amount, merchant, app_name, category, source, notes, payment_state, is_immutable, timestamp, personal_share }) => ({
      sync_id, amount, merchant, app_name, category, source, notes, payment_state, personal_share,
      is_immutable: Boolean(is_immutable),
      timestamp: parseUtcTimestamp(timestamp).toISOString(),
      items: byExpense.get(id) ?? [],
    }));
    const response = await cloudAuthedFetch(`${cfg.url}/rest/v1/rpc/write_ledger_expenses`, cfg, tokenRef, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries }),
    });
    if (!response.ok) throw new Error(`Expense upload failed (HTTP ${response.status}).`);
    for (const e of batch) {
      await db.runAsync(
        `UPDATE expenses SET synced_at = datetime('now'), receipt_synced = 1 WHERE id = ? AND payment_state = ? AND personal_share IS ?`,
        [e.id, e.payment_state, e.personal_share ?? null],
      );
    }
  }

  const checkpoint = await db.getFirstAsync<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'expense_cursor'`);
  let cursor = checkpoint ? JSON.parse(checkpoint.value) as { time: string; id: string } : null;
  let pulled = 0;
  for (;;) {
    const response = await cloudAuthedFetch(`${cfg.url}/rest/v1/rpc/read_ledger_expense_changes`, cfg, tokenRef, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ after_time: cursor?.time ?? null, after_id: cursor?.id ?? null, page_size: 100 }),
    });
    if (!response.ok) throw new Error(`Expense download failed (HTTP ${response.status}).`);
    const rows = (await response.json()) as RemoteLedgerExpense[];
    if (!rows.length) break;
    for (const row of rows) {
      if (row.deleted_at) {
        await db.runAsync(
          `INSERT INTO expense_deletions(sync_id, synced) VALUES (?, 1)
           ON CONFLICT(sync_id) DO UPDATE SET synced = 1`, [row.sync_id],
        );
        await db.runAsync('DELETE FROM expenses WHERE sync_id = ?', [row.sync_id]);
        continue;
      }
      const tombstone = await db.getFirstAsync('SELECT sync_id FROM expense_deletions WHERE sync_id = ?', [row.sync_id]);
      if (tombstone) continue;
      const existing = await db.getFirstAsync<{ id: number }>('SELECT id FROM expenses WHERE sync_id = ?', [row.sync_id]);
      if (!existing) {
        await writeLedgerReceipt(db, {
          amount: row.amount, merchant: row.merchant, app_name: row.app_name, category: row.category,
          source: row.source === 'sms' || row.source === 'notification' || row.source === 'ocr' ? row.source : 'manual',
          notes: row.notes, payment_state: row.payment_state, is_immutable: row.is_immutable, personal_share: row.personal_share,
          created_by_user_id: localUserId,
        }, row.items, row.sync_id, toSqliteUtc(parseUtcTimestamp(row.timestamp)), true);
        pulled++;
      } else {
        await db.runAsync(`INSERT INTO ledger_operations(kind, payload) VALUES ('refresh_receipt', ?)`, [
          JSON.stringify({ sync_id: row.sync_id, items: row.items }),
        ]);
        await db.runAsync(
          `UPDATE expenses SET payment_state = ?, receipt_synced = 1, personal_share = coalesce(?, personal_share),
            merchant = ?, category = ?, app_name = ?, notes = ? WHERE sync_id = ? AND synced_at IS NOT NULL`,
          [row.payment_state, row.personal_share ?? null, row.merchant, row.category, row.app_name, row.notes, row.sync_id],
        );
      }
    }
    const last = rows[rows.length - 1];
    cursor = { time: last.updated_at, id: last.id };
    await db.runAsync(`INSERT INTO app_settings(key, value) VALUES ('expense_cursor', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [JSON.stringify(cursor)]);
    if (rows.length < 100) break;
  }
  return { pushed: expenses.length, pulled };
}

export async function syncWithSupabase(): Promise<SyncResult> {
  const cfg = await getSupabaseConfig();
  const token = await getSetting(SUPABASE_TOKEN_KEY);
  const { user } = await getAuthSessionState();
  if (!cfg.url || !cfg.anonKey || !token || !cfg.cloudUserId ||
      !user || user.cloud_user_id !== cfg.cloudUserId || !isLedgerSelected(ledgerName(user.id))) {
    throw new Error('Sign in to sync this account.');
  }
  const running = syncInFlight.get(user.id);
  if (running) return running;
  const cloudUserId = cfg.cloudUserId;
  const operation = (async () => {
    lastSyncAttempt = { cloudUserId, startedAt: Date.now() };
    const tokenRef = { token };
    const db = await openLedgerWorkspace(user.id);
    await syncSocial(db, cfg, tokenRef, user.id, cloudUserId);
    const { pushed, pulled } = await syncPersonalExpenses(db, cfg, tokenRef, user.id);
    await refreshLinkedFriendProfiles(db, cfg, tokenRef);
    const peerPulled = await syncPeerSplitsWithCloud(db, cfg, tokenRef, cloudUserId, user.id);
    const itemPulled = await syncItemPayments(db, cfg, tokenRef, cloudUserId, user.id);
    const lastSyncedAt = new Date().toISOString();
    await db.runAsync(`INSERT INTO app_settings(key, value) VALUES ('last_cloud_sync', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [lastSyncedAt]);
    return { pushed, pulled: pulled + peerPulled + itemPulled, lastSyncedAt };
  })().catch((error: unknown) => {
    syncFailures.set(user.id, error instanceof Error ? error.message : 'Please try again.');
    throw error;
  }).finally(() => {
    syncInFlight.delete(user.id);
    notifySyncChanged();
    if (syncRequestedAgain) {
      syncRequestedAgain = false;
      scheduleBackgroundSync();
    }
  });
  syncFailures.delete(user.id);
  syncInFlight.set(user.id, operation);
  notifySyncChanged();
  return operation;
}

/** Share an in-flight sync and avoid repeating a full download between adjacent screens. */
export async function refreshCloudIfStale(user: UserAccount): Promise<void> {
  if (!user.cloud_user_id) return;
  const running = syncInFlight.get(user.id);
  if (running) {
    await running;
    return;
  }
  if (lastSyncAttempt?.cloudUserId === user.cloud_user_id &&
      Date.now() - lastSyncAttempt.startedAt < FOREGROUND_REFRESH_GAP_MS) return;

  const cfg = await getSupabaseConfig();
  if (!cfg.autoSync || !cfg.hasCloudSession || cfg.cloudUserId !== user.cloud_user_id) return;
  await syncWithSupabase();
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
    `${cfg.url}/rest/v1/profile_directory?username=eq.${encodeURIComponent(clean)}&select=*&limit=1`,
    {
      headers: buildRestHeaders(cfg.anonKey, token),
    },
  );
  if (!resp.ok) return null;
  const rows = (await resp.json()) as RemoteProfileRecord[];
  return rows[0] ?? null;
}
