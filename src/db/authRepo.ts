import type * as SQLite from 'expo-sqlite';
import { openIdentityDb } from './dbClient';
import { getSettings, setSetting } from './settingsRepo';
import {
  deriveUsernameSuggestion,
  hashPassword,
  normalizeUsername,
  normalizeIndianMobile,
  usernameIdentity,
  sanitizeImageUri,
  sanitizePhoneNumber,
  sanitizeText,
  validateEmail,
  validatePassword,
  validateUsername,
  verifyPassword,
} from '../utils/authValidation';

export const AUTH_USER_ID_KEY = 'auth_user_id';
export const AUTH_GUEST_KEY = 'auth_guest_mode';
export const GOOGLE_CLIENT_ID_KEY = 'google_oauth_client_id';

export type AuthProviderKind = 'email' | 'google';

export interface UserAccount {
  id: number;
  username: string;
  display_name: string;
  email: string;
  phone_number: string | null;
  payment_qr_uri: string | null;
  bio: string | null;
  is_public: number;
  email_verified: number;
  cloud_user_id: string | null;
  auth_provider: AuthProviderKind;
  google_sub: string | null;
  avatar_url: string | null;
  created_at: string;
}

interface UserRow extends UserAccount {
  password_hash: string | null;
}

let _usersTableEnsured = false;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  const db = await openIdentityDb();
  if (!_usersTableEnsured) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS users (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        username      TEXT    NOT NULL UNIQUE,
        display_name  TEXT    NOT NULL DEFAULT '',
        email         TEXT    NOT NULL UNIQUE,
        password_hash TEXT,
        auth_provider TEXT    NOT NULL CHECK (auth_provider IN ('email', 'google')),
        google_sub     TEXT,
        avatar_url     TEXT,
        phone_number   TEXT,
        payment_qr_uri TEXT,
        bio            TEXT,
        is_public      INTEGER NOT NULL DEFAULT 1,
        email_verified INTEGER NOT NULL DEFAULT 1,
        cloud_user_id  TEXT,
        created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    `);
    _usersTableEnsured = true;
  }
  return db;
}

function toPublicUser(row: UserRow): UserAccount {
  const { password_hash: _ignored, ...pub } = row;
  return pub;
}

export async function isUsernameAvailable(
  username: string,
  excludeUserId?: number,
): Promise<boolean> {
  const check = validateUsername(username);
  if (!check.valid) return false;
  const db = await getDb();
  const rows = excludeUserId
    ? await db.getAllAsync<{ id: number }>(
        `SELECT id FROM users WHERE replace(lower(username), '_', '') = ? AND id != ?`,
        [usernameIdentity(check.normalized), excludeUserId],
      )
    : await db.getAllAsync<{ id: number }>(
        `SELECT id FROM users WHERE replace(lower(username), '_', '') = ?`,
        [usernameIdentity(check.normalized)],
      );
  return rows.length === 0;
}

export async function findUserById(id: number): Promise<UserAccount | null> {
  const db = await getDb();
  const rows = await db.getAllAsync<UserRow>(
    `SELECT * FROM users WHERE id = ?`,
    [id],
  );
  return rows[0] ? toPublicUser(rows[0]) : null;
}

export async function findUserByEmail(email: string): Promise<UserAccount | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const db = await getDb();
  const rows = await db.getAllAsync<UserRow>(
    `SELECT * FROM users WHERE email = ?`,
    [normalized],
  );
  return rows[0] ? toPublicUser(rows[0]) : null;
}

export async function findUserByUsername(username: string): Promise<UserAccount | null> {
  const normalized = normalizeUsername(username);
  if (!normalized) return null;
  const db = await getDb();
  const rows = await db.getAllAsync<UserRow>(
    `SELECT * FROM users WHERE username = ?`,
    [normalized],
  );
  return rows[0] ? toPublicUser(rows[0]) : null;
}

export async function resolveEmailForLogin(identifier: string): Promise<string> {
  const trimmed = identifier.trim();
  const isEmail = trimmed.includes('@') && !trimmed.startsWith('@');
  if (isEmail) return trimmed.toLowerCase();
  const normalized = normalizeUsername(trimmed);
  const existing = await findUserByUsername(normalized);
  if (existing) return existing.email;
  throw new Error('Enter the email address for your account to sign in.');
}

export async function listAllUsers(): Promise<UserAccount[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<UserRow>(
    `SELECT * FROM users ORDER BY created_at DESC, id DESC`,
  );
  return rows.map(toPublicUser);
}

async function generateUniqueUsername(seed: string): Promise<string> {
  const base = deriveUsernameSuggestion(seed);
  if (await isUsernameAvailable(base)) return base;
  for (let i = 2; i < 999; i++) {
    const candidate = `${base.slice(0, 16)}_${i}`;
    if (await isUsernameAvailable(candidate)) return candidate;
  }
  return `user_${Date.now().toString(36).slice(-8)}`;
}

export async function registerWithEmail(params: {
  email: string;
  password: string;
  username: string;
  displayName?: string;
  phoneNumber?: string | null;
  paymentQrUri?: string | null;
  emailVerified?: boolean;
  cloudUserId?: string | null;
  activateSession?: boolean;
}): Promise<UserAccount> {
  const emailCheck = validateEmail(params.email);
  if (!emailCheck.valid) throw new Error(emailCheck.error);

  const userCheck = validateUsername(params.username);
  if (!userCheck.valid) throw new Error(userCheck.error);

  const passCheck = validatePassword(params.password);
  if (!passCheck.valid) throw new Error(passCheck.error);

  const db = await getDb();
  const existingEmail = await db.getAllAsync<{ id: number; email_verified: number }>(
    `SELECT id, COALESCE(email_verified, 1) AS email_verified FROM users WHERE email = ?`,
    [emailCheck.normalized],
  );
  if (existingEmail.length > 0 && existingEmail[0].email_verified === 1) {
    throw new Error('An account with this email already exists.');
  }

  const available = await isUsernameAvailable(userCheck.normalized, existingEmail[0]?.id);
  if (!available) {
    throw new Error(`@${userCheck.normalized} is already taken.`);
  }

  const passwordHash = hashPassword(params.password);
  const displayName =
    sanitizeText(params.displayName ?? '', 50) || `@${userCheck.normalized}`;
  const cleanPhone = params.phoneNumber
    ? sanitizePhoneNumber(params.phoneNumber) || null
    : null;
  const cleanQr = sanitizeImageUri(params.paymentQrUri);
  const verifiedInt = params.emailVerified === false ? 0 : 1;

  let targetId: number;
  if (existingEmail.length > 0) {
    targetId = existingEmail[0].id;
    await db.runAsync(
      `UPDATE users
       SET username = ?, display_name = ?, password_hash = ?, phone_number = ?,
           payment_qr_uri = ?, email_verified = ?, cloud_user_id = ?
       WHERE id = ?`,
      [
        userCheck.normalized,
        displayName,
        passwordHash,
        cleanPhone,
        cleanQr,
        verifiedInt,
        params.cloudUserId ?? null,
        targetId,
      ],
    );
  } else {
    const result = await db.runAsync(
      `INSERT INTO users (username, display_name, email, password_hash, auth_provider, phone_number, payment_qr_uri, email_verified, cloud_user_id)
       VALUES (?, ?, ?, ?, 'email', ?, ?, ?, ?)`,
      [
        userCheck.normalized,
        displayName,
        emailCheck.normalized,
        passwordHash,
        cleanPhone,
        cleanQr,
        verifiedInt,
        params.cloudUserId ?? null,
      ],
    );
    targetId = result.lastInsertRowId;
  }

  const created = await findUserById(targetId);
  if (!created) throw new Error('Failed to create account.');
  if (params.activateSession !== false && verifiedInt === 1) {
    await setActiveUserSession(created.id);
  }
  return created;
}

export async function upsertVerifiedCloudUser(params: {
  email: string;
  username: string;
  displayName?: string | null;
  phoneNumber?: string | null;
  paymentQrUri?: string | null;
  avatarUrl?: string | null;
  bio?: string | null;
  isPublic?: boolean;
  cloudUserId: string;
  passwordForLocalShadow?: string;
  authProvider?: AuthProviderKind;
}): Promise<UserAccount> {
  const emailCheck = validateEmail(params.email);
  if (!emailCheck.valid) throw new Error(emailCheck.error);
  const cleanUsername = normalizeUsername(params.username) || deriveUsernameSuggestion(emailCheck.normalized);
  const db = await getDb();

  const existing = await db.getAllAsync<UserRow>(
    `SELECT * FROM users WHERE email = ?`,
    [emailCheck.normalized],
  );
  const passwordHash = params.passwordForLocalShadow
    ? hashPassword(params.passwordForLocalShadow)
    : existing[0]?.password_hash ?? null;

  let userId: number;
  if (existing[0]) {
    userId = existing[0].id;
    await db.runAsync(
      `UPDATE users
       SET username = ?,
           display_name = ?,
           password_hash = COALESCE(?, password_hash),
           phone_number = ?,
           payment_qr_uri = ?,
           avatar_url = ?,
           bio = ?,
           is_public = ?,
           email_verified = 1,
           cloud_user_id = ?
       WHERE id = ?`,
      [
        cleanUsername,
        sanitizeText(params.displayName ?? '', 50) || existing[0].display_name || `@${cleanUsername}`,
        passwordHash,
        params.phoneNumber ? sanitizePhoneNumber(params.phoneNumber) || null : null,
        sanitizeImageUri(params.paymentQrUri),
        sanitizeImageUri(params.avatarUrl),
        params.bio ? sanitizeText(params.bio, 160, true) : null,
        params.isPublic === false ? 0 : 1,
        params.cloudUserId,
        userId,
      ],
    );
  } else {
    const res = await db.runAsync(
      `INSERT INTO users (username, display_name, email, password_hash, auth_provider, phone_number, payment_qr_uri, avatar_url, bio, is_public, email_verified, cloud_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        cleanUsername,
        sanitizeText(params.displayName ?? '', 50) || `@${cleanUsername}`,
        emailCheck.normalized,
        passwordHash,
        params.authProvider ?? 'email',
        params.phoneNumber ? sanitizePhoneNumber(params.phoneNumber) || null : null,
        sanitizeImageUri(params.paymentQrUri),
        sanitizeImageUri(params.avatarUrl),
        params.bio ? sanitizeText(params.bio, 160, true) : null,
        params.isPublic === false ? 0 : 1,
        params.cloudUserId,
      ],
    );
    userId = res.lastInsertRowId;
  }

  const acc = await findUserById(userId);
  if (!acc) throw new Error('Failed to load verified account.');
  await setActiveUserSession(acc.id);
  return acc;
}

const loginAttempts = new Map<string, { count: number; lockUntil: number }>();
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MS = 60_000;

function recordFailedLogin(key: string): void {
  const cur = loginAttempts.get(key) ?? { count: 0, lockUntil: 0 };
  const nextCount = cur.count + 1;
  loginAttempts.set(key, {
    count: nextCount,
    lockUntil: nextCount >= MAX_LOGIN_ATTEMPTS ? Date.now() + LOCKOUT_MS : 0,
  });
}

export async function loginWithEmail(
  identifier: string,
  password: string,
): Promise<UserAccount> {
  const trimmed = identifier.trim();
  if (!trimmed) throw new Error('Enter your email or @username.');
  if (!password) throw new Error('Enter your password.');

  const isEmail = trimmed.includes('@') && !trimmed.startsWith('@');
  const lookup = isEmail ? trimmed.toLowerCase() : normalizeUsername(trimmed);

  const attemptState = loginAttempts.get(lookup);
  if (attemptState && attemptState.lockUntil > Date.now()) {
    const secs = Math.ceil((attemptState.lockUntil - Date.now()) / 1000);
    throw new Error(`Too many failed attempts. Try again in ${secs}s.`);
  }

  const db = await getDb();
  const rows = isEmail
    ? await db.getAllAsync<UserRow>(`SELECT * FROM users WHERE email = ?`, [lookup])
    : await db.getAllAsync<UserRow>(`SELECT * FROM users WHERE username = ?`, [lookup]);

  const user = rows[0];
  if (!user) {
    recordFailedLogin(lookup);
    throw new Error('Invalid credentials.');
  }
  if (user.email_verified === 0) {
    throw new Error('Please confirm your email address via the link sent to your inbox first.');
  }
  if (user.auth_provider === 'google' && !user.password_hash) {
    throw new Error('This account uses Google Sign-In. Continue with Google instead.');
  }
  if (!user.password_hash || !verifyPassword(password, user.password_hash)) {
    recordFailedLogin(lookup);
    throw new Error('Invalid credentials.');
  }

  loginAttempts.delete(lookup);

  // Transparently upgrade legacy SHA-256 hashes to PBKDF2-HMAC-SHA256
  if (!user.password_hash.startsWith('pbkdf2$')) {
    await db.runAsync(`UPDATE users SET password_hash = ? WHERE id = ?`, [
      hashPassword(password),
      user.id,
    ]);
  }

  const pub = toPublicUser(user);
  await setActiveUserSession(pub.id);
  return pub;
}

export async function upsertGoogleUser(params: {
  email: string;
  googleSub?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  preferredUsername?: string;
}): Promise<{ user: UserAccount; isNewUser: boolean }> {
  const emailCheck = validateEmail(params.email);
  if (!emailCheck.valid) throw new Error(emailCheck.error);

  const db = await getDb();
  const existing = await db.getAllAsync<UserRow>(
    `SELECT * FROM users WHERE email = ?`,
    [emailCheck.normalized],
  );

  if (existing[0]) {
    const row = existing[0];
    const nextName =
      (params.displayName ?? '').trim() || row.display_name || `@${row.username}`;
    await db.runAsync(
      `UPDATE users
       SET display_name = ?,
           google_sub = COALESCE(?, google_sub),
           avatar_url = COALESCE(?, avatar_url)
       WHERE id = ?`,
      [nextName, params.googleSub ?? null, params.avatarUrl ?? null, row.id],
    );
    const updated = await findUserById(row.id);
    if (!updated) throw new Error('Failed to load Google account.');
    await setActiveUserSession(updated.id);
    return { user: updated, isNewUser: false };
  }

  let username: string;
  if (params.preferredUsername) {
    const uCheck = validateUsername(params.preferredUsername);
    if (!uCheck.valid) throw new Error(uCheck.error);
    if (!(await isUsernameAvailable(uCheck.normalized))) {
      throw new Error(`@${uCheck.normalized} is already taken.`);
    }
    username = uCheck.normalized;
  } else {
    username = await generateUniqueUsername(
      params.displayName || emailCheck.normalized,
    );
  }

  const displayName = (params.displayName ?? '').trim() || `@${username}`;
  const result = await db.runAsync(
    `INSERT INTO users (username, display_name, email, auth_provider, google_sub, avatar_url)
     VALUES (?, ?, ?, 'google', ?, ?)`,
    [
      username,
      displayName,
      emailCheck.normalized,
      params.googleSub ?? null,
      params.avatarUrl ?? null,
    ],
  );
  const created = await findUserById(result.lastInsertRowId);
  if (!created) throw new Error('Failed to save Google account.');
  await setActiveUserSession(created.id);
  return { user: created, isNewUser: true };
}

export async function updateUserProfile(
  userId: number,
  updates: {
    username?: string;
    displayName?: string;
    phoneNumber?: string | null;
    paymentQrUri?: string | null;
    avatarUrl?: string | null;
    bio?: string | null;
    isPublic?: boolean;
  },
  beforeSave?: (user: UserAccount) => Promise<void>,
): Promise<UserAccount> {
  const current = await findUserById(userId);
  if (!current) throw new Error('Account not found.');

  let nextUsername = current.username;
  if (updates.username !== undefined) {
    const check = validateUsername(updates.username);
    if (!check.valid) throw new Error(check.error);
    const available = await isUsernameAvailable(check.normalized, userId);
    if (!available) throw new Error(`@${check.normalized} is already taken.`);
    nextUsername = check.normalized;
  }

  const nextDisplay =
    updates.displayName !== undefined
      ? sanitizeText(updates.displayName, 50) || `@${nextUsername}`
      : current.display_name;

  const nextPhone =
    updates.phoneNumber !== undefined
      ? normalizeIndianMobile(updates.phoneNumber ?? '')
      : current.phone_number;
  if (updates.phoneNumber?.trim() && !nextPhone) throw new Error('Enter a valid Indian mobile number.');

  const nextQr =
    updates.paymentQrUri !== undefined
      ? sanitizeImageUri(updates.paymentQrUri)
      : current.payment_qr_uri;

  const nextAvatar =
    updates.avatarUrl !== undefined
      ? sanitizeImageUri(updates.avatarUrl)
      : current.avatar_url;

  const nextBio =
    updates.bio !== undefined
      ? sanitizeText(updates.bio ?? '', 160, true) || null
      : current.bio;

  const nextPublic =
    updates.isPublic !== undefined ? (updates.isPublic ? 1 : 0) : current.is_public ?? 1;

  const db = await getDb();
  await beforeSave?.({
    ...current,
    username: nextUsername, display_name: nextDisplay, phone_number: nextPhone,
    payment_qr_uri: nextQr, avatar_url: nextAvatar, bio: nextBio, is_public: nextPublic,
  });
  await db.runAsync(
    `UPDATE users
     SET username = ?, display_name = ?, phone_number = ?, payment_qr_uri = ?,
         avatar_url = ?, bio = ?, is_public = ?
     WHERE id = ?`,
    [nextUsername, nextDisplay, nextPhone, nextQr, nextAvatar, nextBio, nextPublic, userId],
  );
  const updated = await findUserById(userId);
  if (!updated) throw new Error('Failed to update profile.');
  return updated;
}

export async function setActiveUserSession(userId: number | null): Promise<void> {
  if (userId === null) {
    await setSetting(AUTH_USER_ID_KEY, '');
  } else {
    await setSetting(AUTH_USER_ID_KEY, String(userId));
    await setSetting(AUTH_GUEST_KEY, '0');
  }
}

export async function setGuestMode(enabled: boolean): Promise<void> {
  await setSetting(AUTH_GUEST_KEY, enabled ? '1' : '0');
  if (enabled) {
    await setSetting(AUTH_USER_ID_KEY, '');
  }
}

export async function getAuthSessionState(): Promise<{
  user: UserAccount | null;
  isGuest: boolean;
  googleClientId: string | null;
}> {
  const {
    [AUTH_USER_ID_KEY]: rawUserId,
    [AUTH_GUEST_KEY]: rawGuest,
    [GOOGLE_CLIENT_ID_KEY]: googleClientId,
  } = await getSettings(AUTH_USER_ID_KEY, AUTH_GUEST_KEY, GOOGLE_CLIENT_ID_KEY);

  if (rawUserId) {
    const parsedId = Number(rawUserId);
    if (Number.isFinite(parsedId) && parsedId > 0) {
      const user = await findUserById(parsedId);
      if (user) {
        return { user, isGuest: false, googleClientId };
      }
    }
  }

  return {
    user: null,
    isGuest: rawGuest === '1',
    googleClientId,
  };
}
