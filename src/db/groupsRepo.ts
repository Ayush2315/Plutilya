import type * as SQLite from 'expo-sqlite';
import { openPlutilyaDb } from './dbClient';
import { recordActivityEvent } from './activityRepo';
import type { Friend, FriendConnectionStatus, Group } from '../types/models';

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  return openPlutilyaDb();
}

// ─── Composite types ─────────────────────────────────────────────────
export interface GroupWithMembers extends Group {
  member_count: number;
  members: Friend[];
}

// ═══════════════════════════════════════════════════════════════════════
//  FRIENDS
// ═══════════════════════════════════════════════════════════════════════

/** Add a friend (optionally linked to a Plutilya cloud user) and return their ID. */
export async function addFriend(
  name: string,
  phone_number?: string,
  cloudMeta?: {
    username?: string | null;
    cloud_user_id?: string | null;
    connection_status?: FriendConnectionStatus;
    remote_request_id?: string | null;
    payment_qr_uri?: string | null;
    avatar_url?: string | null;
    bio?: string | null;
    is_public?: boolean;
  },
): Promise<number> {
  const db = await getDb();
  const cleanCloudId = cloudMeta?.cloud_user_id?.trim() || null;
  const cleanUsername = cloudMeta?.username?.trim().replace(/^@+/, '').toLowerCase() || null;
  const connStatus: FriendConnectionStatus = cloudMeta?.connection_status ?? 'accepted';

  if (cleanCloudId) {
    const existing = await db.getAllAsync<{ id: number }>(
      `SELECT id FROM friends WHERE cloud_user_id = ? LIMIT 1`,
      [cleanCloudId],
    );
    if (existing[0]) {
      await db.runAsync(
        `UPDATE friends
         SET name = ?,
             phone_number = COALESCE(?, phone_number),
             username = COALESCE(?, username),
             connection_status = COALESCE(?, connection_status),
             remote_request_id = COALESCE(?, remote_request_id),
             payment_qr_uri = COALESCE(?, payment_qr_uri),
             avatar_url = COALESCE(?, avatar_url),
             bio = COALESCE(?, bio),
             is_public = ?
         WHERE id = ?`,
        [
          name,
          phone_number ?? null,
          cleanUsername,
          cloudMeta?.connection_status ?? null,
          cloudMeta?.remote_request_id ?? null,
          cloudMeta?.payment_qr_uri ?? null,
          cloudMeta?.avatar_url ?? null,
          cloudMeta?.bio ?? null,
          cloudMeta?.is_public === false ? 0 : 1,
          existing[0].id,
        ],
      );
      return existing[0].id;
    }
  }

  const result = await db.runAsync(
    `INSERT INTO friends
       (name, phone_number, username, cloud_user_id, connection_status, remote_request_id, payment_qr_uri, avatar_url, bio, is_public)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      name,
      phone_number ?? null,
      cleanUsername,
      cleanCloudId,
      connStatus,
      cloudMeta?.remote_request_id ?? null,
      cloudMeta?.payment_qr_uri ?? null,
      cloudMeta?.avatar_url ?? null,
      cloudMeta?.bio ?? null,
      cloudMeta?.is_public === false ? 0 : 1,
    ],
  );
  return result.lastInsertRowId;
}

/** Approved friends sorted alphabetically (used for splitting & Squad). */
export async function getAllFriends(): Promise<Friend[]> {
  const db = await getDb();
  return db.getAllAsync<Friend>(
    `SELECT * FROM friends
     WHERE COALESCE(connection_status, 'accepted') = 'accepted'
     ORDER BY name COLLATE NOCASE ASC`,
  );
}

/** Pending incoming & sent friend requests. */
export async function getPendingFriendRequests(): Promise<Friend[]> {
  const db = await getDb();
  return db.getAllAsync<Friend>(
    `SELECT * FROM friends
     WHERE connection_status IN ('pending_received', 'pending_sent')
     ORDER BY CASE WHEN connection_status = 'pending_received' THEN 0 ELSE 1 END, name COLLATE NOCASE ASC`,
  );
}

/** Update connection status on a friend row. */
export async function setFriendConnectionStatus(
  friendId: number,
  status: FriendConnectionStatus,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE friends SET connection_status = ? WHERE id = ?`,
    [status, friendId],
  );
}

/** Delete a friend by ID. Returns true if removed. */
export async function deleteFriend(id: number): Promise<boolean> {
  const db = await getDb();
  const result = await db.runAsync(`DELETE FROM friends WHERE id = ?`, [id]);
  return result.changes > 0;
}

/** Update a friend's phone number, payment QR, avatar, bio, or public/private setting. */
export async function updateFriendProfile(
  friendId: number,
  updates: {
    phone_number?: string | null;
    payment_qr_uri?: string | null;
    avatar_url?: string | null;
    bio?: string | null;
    is_public?: boolean;
  },
): Promise<void> {
  const db = await getDb();
  const existing = await db.getAllAsync<Friend>(
    `SELECT * FROM friends WHERE id = ?`,
    [friendId],
  );
  const current = existing[0];
  if (!current) return;
  const nextPhone =
    updates.phone_number !== undefined
      ? updates.phone_number?.trim() || null
      : current.phone_number;
  const nextQr =
    updates.payment_qr_uri !== undefined
      ? updates.payment_qr_uri || null
      : current.payment_qr_uri ?? null;
  const nextAvatar =
    updates.avatar_url !== undefined
      ? updates.avatar_url || null
      : current.avatar_url ?? null;
  const nextBio =
    updates.bio !== undefined ? updates.bio?.trim() || null : current.bio ?? null;
  const nextPublic =
    updates.is_public !== undefined
      ? updates.is_public
        ? 1
        : 0
      : current.is_public ?? 1;
  await db.runAsync(
    `UPDATE friends
     SET phone_number = ?, payment_qr_uri = ?, avatar_url = ?, bio = ?, is_public = ?
     WHERE id = ?`,
    [nextPhone, nextQr, nextAvatar, nextBio, nextPublic, friendId],
  );
}

/** Increment reminder nudge counter on a friend (impacts Trust Score). */
export async function incrementFriendReminderCount(friendId: number): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE friends SET reminder_count = COALESCE(reminder_count, 0) + 1 WHERE id = ?`,
    [friendId],
  );
}

// ═══════════════════════════════════════════════════════════════════════
//  GROUPS
// ═══════════════════════════════════════════════════════════════════════

/** Create a group, link the given friend IDs, and return the new group ID. */
export async function createGroup(
  name: string,
  friendIds: number[],
): Promise<number> {
  const db = await getDb();
  const syncId = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const result = await db.runAsync(
    `INSERT INTO groups (name, sync_id) VALUES (?, ?)`,
    [name, syncId],
  );
  const groupId = result.lastInsertRowId;

  for (const fid of friendIds) {
    await db.runAsync(
      `INSERT OR IGNORE INTO group_members (group_id, friend_id) VALUES (?, ?)`,
      [groupId, fid],
    );
  }

  await recordActivityEvent({
    eventType: 'friend_approved',
    title: `Created group "${name}"`,
    body: `${friendIds.length} member(s) added`,
    relatedId: String(groupId),
  }).catch(() => {});

  return groupId;
}

/** All groups with member count and member details. */
export async function getAllGroupsWithMembers(): Promise<GroupWithMembers[]> {
  const db = await getDb();

  const groups = await db.getAllAsync<Group>(
    `SELECT * FROM groups ORDER BY created_at DESC`,
  );

  const result: GroupWithMembers[] = [];
  for (const g of groups) {
    const members = await db.getAllAsync<Friend>(
      `SELECT f.* FROM friends f
       INNER JOIN group_members gm ON gm.friend_id = f.id
       WHERE gm.group_id = ?
       ORDER BY f.name COLLATE NOCASE ASC`,
      [g.id],
    );
    result.push({ ...g, member_count: members.length, members });
  }

  return result;
}

/** Single group with its members. Returns null if not found. */
export async function getGroupById(
  id: number,
): Promise<GroupWithMembers | null> {
  const db = await getDb();

  const rows = await db.getAllAsync<Group>(
    `SELECT * FROM groups WHERE id = ?`,
    [id],
  );
  const group = rows[0];
  if (!group) return null;

  const members = await db.getAllAsync<Friend>(
    `SELECT f.* FROM friends f
     INNER JOIN group_members gm ON gm.friend_id = f.id
     WHERE gm.group_id = ?
     ORDER BY f.name COLLATE NOCASE ASC`,
    [id],
  );

  return { ...group, member_count: members.length, members };
}

/** Add a friend to a group. */
export async function addMemberToGroup(
  groupId: number,
  friendId: number,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR IGNORE INTO group_members (group_id, friend_id) VALUES (?, ?)`,
    [groupId, friendId],
  );
}

/** Remove a friend from a group. */
export async function removeMemberFromGroup(
  groupId: number,
  friendId: number,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `DELETE FROM group_members WHERE group_id = ? AND friend_id = ?`,
    [groupId, friendId],
  );
}

/** Delete a group by ID. Returns true if removed. */
export async function deleteGroup(id: number): Promise<boolean> {
  const db = await getDb();
  const result = await db.runAsync(`DELETE FROM groups WHERE id = ?`, [id]);
  return result.changes > 0;
}
