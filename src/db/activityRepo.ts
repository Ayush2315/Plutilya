import type * as SQLite from 'expo-sqlite';
import { openPlutilyaDb } from './dbClient';
import type { ActivityEventType } from '../types/models';

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  return openPlutilyaDb();
}

export interface ActivityEventRow {
  id: number;
  remote_id: string | null;
  event_type: ActivityEventType;
  title: string;
  body: string;
  actor_label: string | null;
  related_id: string | null;
  is_urgent: number;
  is_read: number;
  action_state: string;
  created_at: string;
}

const URGENT_TYPES = new Set<ActivityEventType>([
  'friend_request',
  'expense_toward_you',
  'group_invite',
]);

const _activityListeners = new Set<() => void>();

export function onActivityChanged(cb: () => void): () => void {
  _activityListeners.add(cb);
  return () => {
    _activityListeners.delete(cb);
  };
}

export function notifyActivityChanged(): void {
  for (const cb of _activityListeners) {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  }
}

export async function recordActivityEvent(params: {
  remoteId?: string | null;
  eventType: ActivityEventType;
  title: string;
  body?: string;
  actorLabel?: string | null;
  relatedId?: string | null;
  actionState?: string;
}): Promise<void> {
  const db = await getDb();
  const isUrgent = URGENT_TYPES.has(params.eventType) ? 1 : 0;
  const actionState = params.actionState ?? (isUrgent ? 'pending' : 'none');

  if (params.remoteId) {
    const existing = await db.getAllAsync<{ id: number; action_state: string }>(
      `SELECT id, action_state FROM activity_events WHERE remote_id = ? LIMIT 1`,
      [params.remoteId],
    );
    if (existing[0]) {
      await db.runAsync(
        `UPDATE activity_events
         SET title = ?, body = ?, actor_label = ?, related_id = ?, action_state = ?
         WHERE id = ?`,
        [
          params.title,
          params.body ?? '',
          params.actorLabel ?? null,
          params.relatedId ?? null,
          params.actionState ?? existing[0].action_state,
          existing[0].id,
        ],
      );
      notifyActivityChanged();
      return;
    }
  }

  await db.runAsync(
    `INSERT INTO activity_events
       (remote_id, event_type, title, body, actor_label, related_id, is_urgent, is_read, action_state, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, datetime('now'))`,
    [
      params.remoteId ?? null,
      params.eventType,
      params.title,
      params.body ?? '',
      params.actorLabel ?? null,
      params.relatedId ?? null,
      isUrgent,
      actionState,
    ],
  );
  notifyActivityChanged();
}

export async function updateActivityActionState(
  remoteId: string,
  actionState: 'accepted' | 'declined' | 'pending' | 'none',
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE activity_events SET action_state = ?, is_read = 1 WHERE remote_id = ?`,
    [actionState, remoteId],
  );
  notifyActivityChanged();
}

export async function getUrgentNotifications(limit = 20): Promise<ActivityEventRow[]> {
  const db = await getDb();
  return db.getAllAsync<ActivityEventRow>(
    `SELECT * FROM activity_events
     WHERE is_urgent = 1
     ORDER BY CASE WHEN action_state = 'pending' THEN 0 ELSE 1 END, created_at DESC, id DESC
     LIMIT ?`,
    [limit],
  );
}

export async function getAllActivityEvents(limit = 80): Promise<ActivityEventRow[]> {
  const db = await getDb();
  return db.getAllAsync<ActivityEventRow>(
    `SELECT * FROM activity_events
     ORDER BY created_at DESC, id DESC
     LIMIT ?`,
    [limit],
  );
}

export async function getUnreadUrgentCount(): Promise<number> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM activity_events
     WHERE is_urgent = 1 AND (is_read = 0 OR action_state = 'pending')`,
  );
  return rows[0]?.cnt ?? 0;
}

export async function markUrgentNotificationsRead(): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE activity_events SET is_read = 1 WHERE is_urgent = 1 AND action_state <> 'pending'`,
  );
  notifyActivityChanged();
}
