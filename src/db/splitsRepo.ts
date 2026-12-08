import type * as SQLite from 'expo-sqlite';
import { notifyLedgerChanged, openPlutilyaDb } from './dbClient';
import { recordActivityEvent } from './activityRepo';
import { createSalt } from '../utils/authValidation';
import type { Friend, SplitApprovalStatus, SplitDirection, SplitSettlementStatus } from '../types/models';
import type { ParticipantResult, SplitAssignments } from '../services/splitEngine';
import type { ReceiptItemPaymentInput } from './itemPaymentsRepo';
import {
  calculateSplitBalances,
  calculateTrustReport,
  type SplitBalanceBreakdown,
  type TrustReport,
} from '../services/trustScore';

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  return openPlutilyaDb();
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
  settlement_status: SplitSettlementStatus;
  approval_status: SplitApprovalStatus;
  remote_split_id: string | null;
  claimed_paid_at: string | null;
  claimed_by_label: string | null;
  direction: SplitDirection;
  split_ids: string;
}

export interface PendingConfirmationRow {
  expense_id: number;
  merchant: string;
  amount: number;
  friend_id: number;
  friend_name: string;
  total_owed: number;
  claimed_paid_at: string | null;
  claimed_by_label: string | null;
  created_by_user_id: number | null;
  item_payment_id: number | null;
  item_name: string | null;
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
  net_balance: number; // nettable owed_to_me - nettable i_owe
  immutable_owed_to_me?: number;
  immutable_i_owe?: number;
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
): Promise<{ id: number; item_name: string; unit_price: number; quantity: number; is_summary: number }[]> {
  const db = await getDb();
  let items = await db.getAllAsync<{
    id: number;
    item_name: string;
    unit_price: number;
    quantity: number;
    is_summary: number;
  }>(
    `SELECT id, item_name, unit_price, quantity, is_summary FROM expense_items WHERE expense_id = ? ORDER BY id`,
    [expenseId],
  );

  if (items.length === 0) {
    const expense = await db.getAllAsync<{ merchant: string; amount: number }>(
      `SELECT merchant, amount FROM expenses WHERE id = ?`,
      [expenseId],
    );
    if (expense[0]) {
      await db.runAsync(
        `INSERT INTO expense_items (expense_id, item_name, unit_price, quantity, is_summary)
         VALUES (?, ?, ?, 1, 1)`,
        [expenseId, expense[0].merchant, expense[0].amount],
      );
      items = await db.getAllAsync<{
        id: number;
        item_name: string;
        unit_price: number;
        quantity: number;
        is_summary: number;
      }>(
        `SELECT id, item_name, unit_price, quantity, is_summary FROM expense_items WHERE expense_id = ? ORDER BY id`,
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
  personalShare: number,
  itemPayments?: ReceiptItemPaymentInput[],
): Promise<void> {
  const db = await getDb();

  await db.runAsync(`INSERT INTO ledger_operations (kind, payload) VALUES ('splits', ?)`, [
    JSON.stringify({ expenseId, splits, personalShare, item_payments: itemPayments }),
  ]);
  notifyLedgerChanged();
  await recordActivityEvent({
    eventType: 'settlement',
    title: 'Saved bill split',
    body: 'Participant shares are ready to review.',
    relatedId: String(expenseId),
  }).catch(() => {});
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
       COALESCE(SUM(s.share_paise), 0) / 100.0 AS total_owed,
       MIN(s.is_settled) AS is_settled,
       CASE
         WHEN MIN(s.is_settled) = 1 THEN 'paid'
         WHEN MAX(CASE WHEN s.settlement_status = 'pending_confirmation' THEN 1 ELSE 0 END) = 1 THEN 'pending_confirmation'
         ELSE 'unpaid'
       END AS settlement_status,
       COALESCE(MAX(s.approval_status), 'accepted') AS approval_status,
       MAX(s.remote_split_id) AS remote_split_id,
       MAX(s.claimed_paid_at) AS claimed_paid_at,
       MAX(s.claimed_by_label) AS claimed_by_label,
       COALESCE(MAX(s.direction), 'owed_to_me') AS direction,
       GROUP_CONCAT(s.id) AS split_ids
     FROM item_splits s
     INNER JOIN expense_items ei ON ei.id = s.expense_item_id
     INNER JOIN friends f ON f.id = s.friend_id
     WHERE ei.expense_id = ? AND s.item_payment_id IS NULL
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
  actingUserId?: number | null,
): Promise<{ createdAt: string | null }> {
  const db = await getDb();
  const expRows = await db.getAllAsync<{
    created_by_user_id: number | null;
    remote_creator_id: string | null;
  }>(
    `SELECT created_by_user_id, remote_creator_id FROM expenses WHERE id = ?`,
    [expenseId],
  );
  const exp = expRows[0];
  if (
    exp &&
    (exp.remote_creator_id != null ||
      (exp.created_by_user_id != null && actingUserId !== exp.created_by_user_id))
  ) {
    throw new Error('Only the spend creator can directly mark this split as paid.');
  }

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
         settlement_status = CASE WHEN ? = 1 THEN 'paid' ELSE 'unpaid' END,
         settled_at = CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END,
         claimed_paid_at = NULL,
         claimed_by_label = NULL,
         settlement_revision = ?
     WHERE friend_id = ?
       AND item_payment_id IS NULL AND expense_item_id IN (SELECT id FROM expense_items WHERE expense_id = ?)`,
    [settled ? 1 : 0, settled ? 1 : 0, settled ? 1 : 0, createSalt(), friendId, expenseId],
  );
  notifyLedgerChanged();
  await recordActivityEvent({
    eventType: 'settlement',
    title: settled ? 'Split marked paid' : 'Split unmarked',
    body: `Expense #${expenseId} settlement updated.`,
    relatedId: String(expenseId),
  }).catch(() => {});
  return { createdAt };
}

/** Participant approves or declines an incoming split created toward them. */
export async function respondToIncomingSplitLocal(
  expenseId: number,
  remoteSplitId: string,
  approve: boolean,
  database?: SQLite.SQLiteDatabase,
): Promise<void> {
  const db = database ?? await getDb();
  const status: SplitApprovalStatus = approve ? 'accepted' : 'declined';
  await db.runAsync(
    `UPDATE item_splits
     SET approval_status = ?
     WHERE remote_split_id = ?
       AND item_payment_id IS NULL AND expense_item_id IN (SELECT id FROM expense_items WHERE expense_id = ?)`,
    [status, remoteSplitId, expenseId],
  );
  notifyLedgerChanged();
}

/** Participant marks themselves as paid; awaits creator confirmation. */
export async function claimFriendSplitPaid(
  expenseId: number,
  friendId: number,
  claimedByLabel?: string | null,
): Promise<void> {
  const db = await getDb();
  const expRows = await db.getAllAsync<{ is_immutable: number }>(
    `SELECT COALESCE(is_immutable, 0) AS is_immutable FROM expenses WHERE id = ?`,
    [expenseId],
  );
  if (expRows[0]?.is_immutable === 1) {
    throw new Error('Immutable spends can only be marked paid by the creator.');
  }
  const result = await db.runAsync(
    `UPDATE item_splits
     SET is_settled = 0,
         settlement_status = 'pending_confirmation',
         claimed_paid_at = datetime('now'),
         claimed_by_label = ?,
         settlement_revision = ?
     WHERE friend_id = ?
       AND approval_status = 'accepted'
       AND settlement_status = 'unpaid'
       AND item_payment_id IS NULL
       AND (remote_split_id IS NULL OR direction = 'i_owe' OR
            NOT EXISTS (SELECT 1 FROM expenses WHERE id = ? AND remote_creator_id IS NOT NULL))
       AND expense_item_id IN (SELECT id FROM expense_items WHERE expense_id = ?)`,
    [claimedByLabel ?? null, createSalt(), friendId, expenseId, expenseId],
  );
  if (result.changes === 0) throw new Error('Only an approved, unpaid share can be marked paid.');
  notifyLedgerChanged();
  await recordActivityEvent({
    eventType: 'settlement',
    title: 'Marked split paid',
    body: `Payment confirmation requested on Expense #${expenseId}.`,
    relatedId: String(expenseId),
  }).catch(() => {});
}

/** Creator approves or declines a participant's "mark yourself as paid" claim. */
export async function resolveFriendSplitClaim(
  expenseId: number,
  friendId: number,
  approve: boolean,
  actingUserId?: number | null,
): Promise<{ createdAt: string | null }> {
  return toggleFriendExpenseSettled(expenseId, friendId, approve, actingUserId);
}

/** Lightweight query for pending participant payment confirmations awaiting creator approval. */
export async function getPendingConfirmations(userId: number | null): Promise<PendingConfirmationRow[]> {
  const db = await getDb();
  return db.getAllAsync<PendingConfirmationRow>(
    `SELECT * FROM (SELECT
       ei.expense_id,
       e.merchant,
       e.amount,
       s.friend_id,
       f.name AS friend_name,
       COALESCE(SUM(s.share_paise), 0) / 100.0 AS total_owed,
       MAX(s.claimed_paid_at) AS claimed_paid_at,
       MAX(s.claimed_by_label) AS claimed_by_label,
       e.created_by_user_id, NULL AS item_payment_id, NULL AS item_name
     FROM item_splits s
     INNER JOIN expense_items ei ON ei.id = s.expense_item_id
     INNER JOIN expenses e ON e.id = ei.expense_id
     INNER JOIN friends f ON f.id = s.friend_id
     WHERE s.is_settled = 0 AND s.settlement_status = 'pending_confirmation'
       AND s.approval_status = 'accepted' AND e.remote_creator_id IS NULL
       AND s.item_payment_id IS NULL AND (e.created_by_user_id IS NULL OR e.created_by_user_id = ?)
     GROUP BY ei.expense_id, s.friend_id
     UNION ALL
     SELECT i.expense_id, e.merchant, e.amount, coalesce(p.counterparty_id, 0), p.debtor_label, p.share_amount,
       p.claimed_paid_at, NULL, e.created_by_user_id, p.id, i.item_name
     FROM expense_item_payments p JOIN expense_items i ON i.id = p.expense_item_id JOIN expenses e ON e.id = i.expense_id
     WHERE p.can_confirm = 1 AND p.approval_status = 'accepted' AND p.settlement_status = 'pending_confirmation'
     ) ORDER BY claimed_paid_at DESC
     LIMIT 20`,
    [userId],
  );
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
       (COALESCE(b.owed_paise, 0) - COALESCE(b.owe_paise, 0)) / 100.0 AS total_unsettled
     FROM friends f
     INNER JOIN group_members gm ON gm.friend_id = f.id
     LEFT JOIN ledger_outstanding b ON b.friend_id = f.id
     WHERE gm.group_id = ? AND gm.invite_status = 'accepted'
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
     WHERE s.is_settled = 0 AND COALESCE(s.approval_status, 'accepted') = 'accepted'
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
           WHEN s.is_settled = 0 AND COALESCE(e.is_immutable, 0) = 0 AND COALESCE(s.direction, 'owed_to_me') = 'owed_to_me' THEN s.share_amount
           WHEN s.is_settled = 0 AND COALESCE(e.is_immutable, 0) = 0 AND s.direction = 'i_owe' THEN -s.share_amount
           ELSE 0
         END
       ), 0) AS net_balance,
       COALESCE(SUM(CASE WHEN s.is_settled = 0 AND COALESCE(e.is_immutable, 0) = 1 AND COALESCE(s.direction, 'owed_to_me') = 'owed_to_me' THEN s.share_amount ELSE 0 END), 0) AS immutable_owed_to_me,
       COALESCE(SUM(CASE WHEN s.is_settled = 0 AND COALESCE(e.is_immutable, 0) = 1 AND s.direction = 'i_owe' THEN s.share_amount ELSE 0 END), 0) AS immutable_i_owe,
       COALESCE(SUM(CASE WHEN s.is_settled = 1 THEN 1 ELSE 0 END), 0) AS settled_count,
       COALESCE(SUM(CASE WHEN s.is_settled = 1 THEN s.share_amount ELSE 0 END), 0) AS settled_volume
     FROM friends f
     LEFT JOIN item_splits s ON s.friend_id = f.id AND COALESCE(s.approval_status, 'accepted') = 'accepted'
     LEFT JOIN expense_items ei ON ei.id = s.expense_item_id
     LEFT JOIN expenses e ON e.id = ei.expense_id
     WHERE COALESCE(f.connection_status, 'accepted') = 'accepted'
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

export interface FriendExpenseSplitItem {
  expense_id: number;
  merchant: string;
  expense_amount: number;
  timestamp: string;
  is_immutable: boolean;
  created_by_user_id: number | null;
  direction: SplitDirection;
  share_amount: number;
  is_settled: number;
  settlement_status: SplitSettlementStatus;
}

export interface FriendProfileSummary {
  friend: Friend;
  balances: SplitBalanceBreakdown;
  trustReport: TrustReport;
  immutableSpends: FriendExpenseSplitItem[];
  nettableSpends: FriendExpenseSplitItem[];
}

export async function getFriendProfileSummary(
  friendId: number,
): Promise<FriendProfileSummary | null> {
  const db = await getDb();
  const friendRows = await db.getAllAsync<Friend>(
    `SELECT * FROM friends WHERE id = ?`,
    [friendId],
  );
  const friend = friendRows[0];
  if (!friend) return null;

  const rows = await db.getAllAsync<{
    expense_id: number;
    merchant: string;
    expense_amount: number;
    timestamp: string;
    is_immutable: number;
    created_by_user_id: number | null;
    direction: SplitDirection;
    share_amount: number;
    is_settled: number;
    settlement_status: SplitSettlementStatus;
    created_at: string | null;
    settled_at: string | null;
  }>(
    `SELECT
       e.id AS expense_id,
       e.merchant,
       e.amount AS expense_amount,
       e.timestamp,
       COALESCE(e.is_immutable, 0) AS is_immutable,
       e.created_by_user_id,
       COALESCE(s.direction, 'owed_to_me') AS direction,
       COALESCE(SUM(s.share_paise), 0) / 100.0 AS share_amount,
       MIN(s.is_settled) AS is_settled,
       CASE
         WHEN MIN(s.is_settled) = 1 THEN 'paid'
         WHEN MAX(CASE WHEN s.settlement_status = 'pending_confirmation' THEN 1 ELSE 0 END) = 1 THEN 'pending_confirmation'
         ELSE 'unpaid'
       END AS settlement_status,
       MAX(s.created_at) AS created_at,
       MAX(s.settled_at) AS settled_at
     FROM item_splits s
     INNER JOIN expense_items ei ON ei.id = s.expense_item_id
     INNER JOIN expenses e ON e.id = ei.expense_id
     WHERE s.friend_id = ? AND COALESCE(s.approval_status, 'accepted') = 'accepted'
     GROUP BY e.id, s.direction, s.is_settled
     ORDER BY e.timestamp DESC`,
    [friendId],
  );

  const items: FriendExpenseSplitItem[] = rows.map((r) => ({
    expense_id: r.expense_id,
    merchant: r.merchant,
    expense_amount: r.expense_amount,
    timestamp: r.timestamp,
    is_immutable: r.is_immutable === 1,
    created_by_user_id: r.created_by_user_id,
    direction: r.direction,
    share_amount: Math.round(r.share_amount * 100) / 100,
    is_settled: r.is_settled,
    settlement_status: r.settlement_status,
  }));

  const balances = calculateSplitBalances(
    items.map((it) => ({
      amount: it.share_amount,
      direction: it.direction,
      isImmutable: it.is_immutable,
      isSettled: it.is_settled === 1,
    })),
  );

  // Friend's trust report: from friend's perspective, if direction === 'i_owe' they lent to you;
  // if direction === 'owed_to_me' they borrowed from you.
  let friendLent = 0;
  let friendBorrowed = 0;
  let friendOwedToThem = 0;
  let friendTheyOwe = 0;
  let settledCount = 0;
  let totalSettleDays = 0;
  let maxOverdueDays = 0;
  const nowMs = Date.now();

  for (const r of rows) {
    if (r.direction === 'i_owe') {
      friendLent += r.share_amount;
      if (r.is_settled === 0) friendOwedToThem += r.share_amount;
    } else {
      friendBorrowed += r.share_amount;
      if (r.is_settled === 0) friendTheyOwe += r.share_amount;
    }
    if (r.is_settled === 1) {
      settledCount += 1;
      if (r.created_at && r.settled_at) {
        const diffDays = Math.max(
          0,
          (Date.parse(r.settled_at) - Date.parse(r.created_at)) / 86400000,
        );
        if (Number.isFinite(diffDays)) totalSettleDays += diffDays;
      }
    } else if (r.created_at && r.direction === 'owed_to_me') {
      const ageDays = Math.max(0, (nowMs - Date.parse(r.created_at)) / 86400000);
      if (Number.isFinite(ageDays)) maxOverdueDays = Math.max(maxOverdueDays, ageDays);
    }
  }

  const trustReport = calculateTrustReport({
    totalLent: friendLent,
    totalBorrowed: friendBorrowed,
    currentlyOwedToMe: friendOwedToThem,
    currentlyIOwe: friendTheyOwe,
    settledCount,
    avgSettleDays: settledCount > 0 ? totalSettleDays / settledCount : 0,
    reminderCount: friend.reminder_count ?? 0,
    overdueDays: maxOverdueDays,
  });

  return {
    friend,
    balances,
    trustReport,
    immutableSpends: items.filter((i) => i.is_immutable),
    nettableSpends: items.filter((i) => !i.is_immutable),
  };
}

/** Your own Trust Score / Credit Report across the entire ledger. */
export async function getMyTrustReport(database?: SQLite.SQLiteDatabase): Promise<TrustReport> {
  const db = database ?? await getDb();
  const rows = await db.getAllAsync<{
    direction: SplitDirection;
    share_amount: number;
    is_settled: number;
    created_at: string | null;
    settled_at: string | null;
  }>(
    `SELECT
       COALESCE(direction, 'owed_to_me') AS direction,
       share_amount,
       is_settled,
       created_at,
       settled_at
     FROM item_splits
     WHERE COALESCE(approval_status, 'accepted') = 'accepted'`,
  );

  let totalLent = 0;
  let totalBorrowed = 0;
  let currentlyOwedToMe = 0;
  let currentlyIOwe = 0;
  let settledCount = 0;
  let totalSettleDays = 0;
  let maxOverdueDays = 0;
  const nowMs = Date.now();

  for (const r of rows) {
    if (r.direction === 'owed_to_me') {
      totalLent += r.share_amount;
      if (r.is_settled === 0) currentlyOwedToMe += r.share_amount;
    } else {
      totalBorrowed += r.share_amount;
      if (r.is_settled === 0) currentlyIOwe += r.share_amount;
    }
    if (r.is_settled === 1) {
      settledCount += 1;
      if (r.created_at && r.settled_at) {
        const diffDays = Math.max(
          0,
          (Date.parse(r.settled_at) - Date.parse(r.created_at)) / 86400000,
        );
        if (Number.isFinite(diffDays)) totalSettleDays += diffDays;
      }
    } else if (r.created_at && r.direction === 'i_owe') {
      const ageDays = Math.max(0, (nowMs - Date.parse(r.created_at)) / 86400000);
      if (Number.isFinite(ageDays)) maxOverdueDays = Math.max(maxOverdueDays, ageDays);
    }
  }

  return calculateTrustReport({
    totalLent,
    totalBorrowed,
    currentlyOwedToMe,
    currentlyIOwe,
    settledCount,
    avgSettleDays: settledCount > 0 ? totalSettleDays / settledCount : 0,
    reminderCount: 0,
    overdueDays: maxOverdueDays,
  });
}
