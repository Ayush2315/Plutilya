import * as SQLite from 'expo-sqlite';
import type { SplitDirection } from '../types/models';
import type { ParticipantResult, SplitAssignments } from '../services/splitEngine';

const DB_NAME = 'plutilya.db';

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  return SQLite.openDatabaseAsync(DB_NAME);
}

// ─── Input for saving splits ─────────────────────────────────────────
export interface SplitInput {
  expense_item_id: number;
  friend_id: number;
  share_quantity: number;
  share_amount: number;
  direction?: SplitDirection;
}

// ─── Summary row for display ─────────────────────────────────────────
export interface FriendSplitSummary {
  friend_id: number;
  friend_name: string;
  phone_number: string | null;
  total_owed: number;
  is_settled: number; // 0 or 1
  direction: SplitDirection;
  split_ids: string;
}

// ─── Group dues row ──────────────────────────────────────────────────
export interface GroupDuesRow {
  friend_id: number;
  friend_name: string;
  phone_number: string | null;
  total_unsettled: number; // positive = friend owes you; negative = you owe friend
}

// ─── Global pending dues row ─────────────────────────────────────────
export interface PendingDueRow {
  friend_id: number;
  friend_name: string;
  phone_number: string | null;
  total_owed: number;
}

export interface FriendLedgerStats {
  friend_id: number;
  friend_name: string;
  phone_number: string | null;
  owed_to_me: number; // friend owes you (unsettled)
  i_owe: number; // you owe friend (unsettled)
  net_balance: number; // owed_to_me - i_owe
  settled_count: number;
  settled_volume: number;
}

export interface GlobalLedgerSummary {
  owedToMeTotal: number;
  iOweTotal: number;
  netBalance: number;
  unsettledFriendCount: number;
  settledCount: number;
  friendLedgers: FriendLedgerStats[];
}

// ═════════════════════════════════════════════════════════════════════
//  ENSURE SYNTHETIC ITEM (for non-itemized expenses)
// ═════════════════════════════════════════════════════════════════════

export async function ensureExpenseItems(
  expenseId: number,
): Promise<{ id: number; item_name: string; unit_price: number; quantity: number }[]> {
  const db = await getDb();
  let items = await db.getAllAsync<{
    id: number;
    item_name: string;
    unit_price: number;
    quantity: number;
  }>(
    `SELECT id, item_name, unit_price, quantity FROM expense_items WHERE expense_id = ?`,
    [expenseId],
  );

  if (items.length === 0) {
    const expense = await db.getAllAsync<{ merchant: string; amount: number }>(
      `SELECT merchant, amount FROM expenses WHERE id = ?`,
      [expenseId],
    );
    if (expense[0]) {
      await db.runAsync(
        `INSERT INTO expense_items (expense_id, item_name, unit_price, quantity)
         VALUES (?, ?, ?, 1)`,
        [expenseId, expense[0].merchant, expense[0].amount],
      );
      items = await db.getAllAsync<{
        id: number;
        item_name: string;
        unit_price: number;
        quantity: number;
      }>(
        `SELECT id, item_name, unit_price, quantity FROM expense_items WHERE expense_id = ?`,
        [expenseId],
      );
    }
  }

  return items;
}

// ═════════════════════════════════════════════════════════════════════
//  SAVE / READ / TOGGLE SPLITS
// ═════════════════════════════════════════════════════════════════════

export async function saveExpenseSplits(
  expenseId: number,
  splits: SplitInput[],
): Promise<void> {
  const db = await getDb();

  await db.runAsync(
    `DELETE FROM item_splits WHERE expense_item_id IN
       (SELECT id FROM expense_items WHERE expense_id = ?)`,
    [expenseId],
  );

  for (const s of splits) {
    const roundedAmount = Math.round(s.share_amount * 100) / 100;
    const direction: SplitDirection = s.direction ?? 'owed_to_me';
    await db.runAsync(
      `INSERT INTO item_splits (expense_item_id, friend_id, share_quantity, share_amount, is_settled, direction, created_at)
       VALUES (?, ?, ?, ?, 0, ?, datetime('now'))`,
      [s.expense_item_id, s.friend_id, s.share_quantity, roundedAmount, direction],
    );
  }
}

export async function getSplitsByExpenseId(
  expenseId: number,
): Promise<FriendSplitSummary[]> {
  const db = await getDb();
  return db.getAllAsync<FriendSplitSummary>(
    `SELECT
       s.friend_id,
       f.name AS friend_name,
       f.phone_number,
       COALESCE(SUM(s.share_amount), 0) AS total_owed,
       MIN(s.is_settled) AS is_settled,
       COALESCE(MAX(s.direction), 'owed_to_me') AS direction,
       GROUP_CONCAT(s.id) AS split_ids
     FROM item_splits s
     INNER JOIN expense_items ei ON ei.id = s.expense_item_id
     INNER JOIN friends f ON f.id = s.friend_id
     WHERE ei.expense_id = ?
     GROUP BY s.friend_id
     ORDER BY f.name COLLATE NOCASE ASC`,
    [expenseId],
  );
}

/** Real itemized split rows for WhatsApp/SMS bill breakdown sharing. */
export async function getDetailedSplitsByExpenseId(
  expenseId: number,
): Promise<ParticipantResult[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    friend_id: number;
    friend_name: string;
    expense_item_id: number;
    item_name: string;
    share_quantity: number;
    share_amount: number;
  }>(
    `SELECT
       s.friend_id,
       f.name AS friend_name,
       s.expense_item_id,
       ei.item_name,
       s.share_quantity,
       s.share_amount
     FROM item_splits s
     INNER JOIN expense_items ei ON ei.id = s.expense_item_id
     INNER JOIN friends f ON f.id = s.friend_id
     WHERE ei.expense_id = ?
     ORDER BY f.name COLLATE NOCASE ASC, ei.id ASC`,
    [expenseId],
  );

  const byFriend = new Map<number, ParticipantResult>();
  for (const r of rows) {
    let entry = byFriend.get(r.friend_id);
    if (!entry) {
      entry = {
        participantId: r.friend_id,
        name: r.friend_name,
        itemSubtotal: 0,
        extraFeeShare: 0,
        finalTotal: 0,
        itemBreakdown: [],
      };
      byFriend.set(r.friend_id, entry);
    }
    entry.finalTotal = Math.round((entry.finalTotal + r.share_amount) * 100) / 100;
    entry.itemSubtotal = entry.finalTotal;
    entry.itemBreakdown.push({
      itemId: r.expense_item_id,
      item_name: r.item_name,
      shareQty: r.share_quantity,
      amount: r.share_amount,
    });
  }

  return Array.from(byFriend.values());
}

/** Preload existing friend IDs & item assignments when re-splitting an expense. */
export async function getExistingSplitBootstrap(expenseId: number): Promise<{
  friendIds: number[];
  assignments: SplitAssignments;
}> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    expense_item_id: number;
    friend_id: number;
    share_quantity: number;
    direction: SplitDirection;
  }>(
    `SELECT s.expense_item_id, s.friend_id, s.share_quantity, COALESCE(s.direction, 'owed_to_me') AS direction
     FROM item_splits s
     INNER JOIN expense_items ei ON ei.id = s.expense_item_id
     WHERE ei.expense_id = ?`,
    [expenseId],
  );

  const friendIdSet = new Set<number>();
  const assignments: SplitAssignments = {};

  for (const r of rows) {
    friendIdSet.add(r.friend_id);
    const key = r.direction === 'i_owe' ? 'ME' : String(r.friend_id);
    if (!assignments[r.expense_item_id]) assignments[r.expense_item_id] = {};
    assignments[r.expense_item_id][key] = r.share_quantity;
  }

  return {
    friendIds: Array.from(friendIdSet),
    assignments,
  };
}

export async function toggleFriendExpenseSettled(
  expenseId: number,
  friendId: number,
  settled: boolean,
): Promise<{ createdAt: string | null }> {
  const db = await getDb();
  let createdAt: string | null = null;
  if (settled) {
    const existing = await db.getAllAsync<{ created_at: string | null }>(
      `SELECT s.created_at FROM item_splits s
       INNER JOIN expense_items ei ON ei.id = s.expense_item_id
       WHERE s.friend_id = ? AND ei.expense_id = ?
       LIMIT 1`,
      [friendId, expenseId],
    );
    createdAt = existing[0]?.created_at ?? null;
  }

  await db.runAsync(
    `UPDATE item_splits
     SET is_settled = ?,
         settled_at = CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END
     WHERE friend_id = ?
       AND expense_item_id IN (SELECT id FROM expense_items WHERE expense_id = ?)`,
    [settled ? 1 : 0, settled ? 1 : 0, friendId, expenseId],
  );
  return { createdAt };
}

/** Net unsettled balance per group member (positive = owes you, negative = you owe them). */
export async function getGroupDuesSummary(
  groupId: number,
): Promise<GroupDuesRow[]> {
  const db = await getDb();
  return db.getAllAsync<GroupDuesRow>(
    `SELECT
       f.id AS friend_id,
       f.name AS friend_name,
       f.phone_number,
       COALESCE(SUM(
         CASE
           WHEN s.is_settled = 0 AND COALESCE(s.direction, 'owed_to_me') = 'owed_to_me' THEN s.share_amount
           WHEN s.is_settled = 0 AND s.direction = 'i_owe' THEN -s.share_amount
           ELSE 0
         END
       ), 0) AS total_unsettled
     FROM friends f
     INNER JOIN group_members gm ON gm.friend_id = f.id
     LEFT JOIN item_splits s ON s.friend_id = f.id
     WHERE gm.group_id = ?
     GROUP BY f.id
     ORDER BY total_unsettled DESC`,
    [groupId],
  );
}

/** Friends who net owe you money across all splits (net_balance > 0). */
export async function getAllPendingDues(): Promise<PendingDueRow[]> {
  const db = await getDb();
  return db.getAllAsync<PendingDueRow>(
    `SELECT
       f.id AS friend_id,
       f.name AS friend_name,
       f.phone_number,
       COALESCE(SUM(
         CASE
           WHEN COALESCE(s.direction, 'owed_to_me') = 'owed_to_me' THEN s.share_amount
           WHEN s.direction = 'i_owe' THEN -s.share_amount
           ELSE 0
         END
       ), 0) AS total_owed
     FROM item_splits s
     INNER JOIN friends f ON f.id = s.friend_id
     WHERE s.is_settled = 0
     GROUP BY f.id
     HAVING total_owed > 0.005
     ORDER BY total_owed DESC`,
  );
}

/** Full bidirectional ledger across all friends for personas, reminders, and net balance. */
export async function getGlobalLedgerSummary(): Promise<GlobalLedgerSummary> {
  const db = await getDb();
  const rows = await db.getAllAsync<FriendLedgerStats>(
    `SELECT
       f.id AS friend_id,
       f.name AS friend_name,
       f.phone_number,
       COALESCE(SUM(CASE WHEN s.is_settled = 0 AND COALESCE(s.direction, 'owed_to_me') = 'owed_to_me' THEN s.share_amount ELSE 0 END), 0) AS owed_to_me,
       COALESCE(SUM(CASE WHEN s.is_settled = 0 AND s.direction = 'i_owe' THEN s.share_amount ELSE 0 END), 0) AS i_owe,
       COALESCE(SUM(
         CASE
           WHEN s.is_settled = 0 AND COALESCE(s.direction, 'owed_to_me') = 'owed_to_me' THEN s.share_amount
           WHEN s.is_settled = 0 AND s.direction = 'i_owe' THEN -s.share_amount
           ELSE 0
         END
       ), 0) AS net_balance,
       COALESCE(SUM(CASE WHEN s.is_settled = 1 THEN 1 ELSE 0 END), 0) AS settled_count,
       COALESCE(SUM(CASE WHEN s.is_settled = 1 THEN s.share_amount ELSE 0 END), 0) AS settled_volume
     FROM friends f
     LEFT JOIN item_splits s ON s.friend_id = f.id
     GROUP BY f.id
     ORDER BY net_balance DESC, f.name COLLATE NOCASE ASC`,
  );

  let owedToMeTotal = 0;
  let iOweTotal = 0;
  let unsettledFriendCount = 0;
  let settledCount = 0;

  for (const r of rows) {
    owedToMeTotal += r.owed_to_me;
    iOweTotal += r.i_owe;
    if (r.owed_to_me > 0.005 || r.i_owe > 0.005) unsettledFriendCount += 1;
    settledCount += r.settled_count;
  }

  return {
    owedToMeTotal: Math.round(owedToMeTotal * 100) / 100,
    iOweTotal: Math.round(iOweTotal * 100) / 100,
    netBalance: Math.round((owedToMeTotal - iOweTotal) * 100) / 100,
    unsettledFriendCount,
    settledCount,
    friendLedgers: rows,
  };
}
