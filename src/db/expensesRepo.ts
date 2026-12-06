import type * as SQLite from 'expo-sqlite';
import { notifyLedgerChanged, openPlutilyaDb } from './dbClient';
import { recordActivityEvent } from './activityRepo';
import type { Expense, ExpensePaymentState, ExpenseSource } from '../types/models';

/** Lazily resolved handle — shared per-tab connection from dbClient.ts. */
async function getDb(): Promise<SQLite.SQLiteDatabase> {
  return openPlutilyaDb();
}

// ─── Input type for expense creation ─────────────────────────────────
export interface AddExpenseInput {
  amount: number;
  merchant: string;
  category: string;
  app_name?: string | null;
  notes?: string | null;
  source?: ExpenseSource;
  paid_by_friend_id?: number | null;
  payment_state?: ExpensePaymentState;
  created_by_user_id?: number | null;
  is_immutable?: boolean;
}

// ─── Summary row returned by getCategorySummary ──────────────────────
export interface CategorySummaryRow {
  category: string;
  total: number;
  count: number;
}

// ─── App breakdown row ───────────────────────────────────────────────
export interface AppBreakdownRow {
  app_name: string | null;
  total: number;
  count: number;
}

// ─── CRUD Functions ──────────────────────────────────────────────────

/** Insert an expense and return its new id. Source defaults to 'manual'. */
export async function addExpense(input: AddExpenseInput): Promise<number> {
  const db = await getDb();
  const source: ExpenseSource = input.source ?? 'manual';
  const paymentState: ExpensePaymentState = input.payment_state ?? 'paid';
  const result = await db.runAsync(
    `INSERT INTO expenses (amount, merchant, category, app_name, source, timestamp, notes, paid_by_friend_id, payment_state, created_by_user_id, is_immutable)
     VALUES (?, ?, ?, ?, ?, datetime('now'), ?, ?, ?, ?, ?)`,
    [
      input.amount,
      input.merchant,
      input.category,
      input.app_name ?? null,
      source,
      input.notes ?? null,
      input.paid_by_friend_id ?? null,
      paymentState,
      input.created_by_user_id ?? null,
      input.is_immutable ? 1 : 0,
    ],
  );
  notifyLedgerChanged();
  await recordActivityEvent({
    eventType: 'expense_logged',
    title: `Logged ${input.merchant || 'Spend'}`,
    body: `₹${input.amount.toFixed(2)} · ${input.category}`,
    relatedId: String(result.lastInsertRowId),
  }).catch(() => {});
  return result.lastInsertRowId;
}

/** Mark an unpaid expense as paid by the creator (null) or a specific friend. */
export async function markExpenseAsPaid(
  expenseId: number,
  paidByFriendId: number | null = null,
  actingUserId?: number | null,
): Promise<void> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    created_by_user_id: number | null;
    remote_creator_id: string | null;
  }>(
    `SELECT created_by_user_id, remote_creator_id FROM expenses WHERE id = ?`,
    [expenseId],
  );
  const exp = rows[0];
  if (
    exp &&
    (exp.remote_creator_id != null ||
      (exp.created_by_user_id != null && actingUserId !== exp.created_by_user_id))
  ) {
    throw new Error('Only the spend creator can mark this spend as paid.');
  }
  await db.runAsync(
    `UPDATE expenses
     SET payment_state = 'paid', paid_by_friend_id = ?, synced_at = NULL
     WHERE id = ?`,
    [paidByFriendId, expenseId],
  );
  notifyLedgerChanged();
}

/**
 * Total amount + count per category.
 * Pass monthFilter as 'YYYY-MM' to restrict to a single month.
 */
export async function getCategorySummary(
  monthFilter?: string,
): Promise<CategorySummaryRow[]> {
  const db = await getDb();
  if (monthFilter) {
    return db.getAllAsync<CategorySummaryRow>(
      `SELECT category,
              COALESCE(SUM(amount), 0) AS total,
              COUNT(*) AS count
       FROM expenses
       WHERE strftime('%Y-%m', timestamp) = ?
       GROUP BY category`,
      [monthFilter],
    );
  }
  return db.getAllAsync<CategorySummaryRow>(
    `SELECT category,
            COALESCE(SUM(amount), 0) AS total,
            COUNT(*) AS count
     FROM expenses
     GROUP BY category`,
  );
}

/** Total amount + count per category between inclusive UTC timestamps. */
export async function getCategorySummaryForRange(
  startUtc: string,
  endUtc: string,
): Promise<CategorySummaryRow[]> {
  const db = await getDb();
  return db.getAllAsync<CategorySummaryRow>(
    `SELECT category,
            COALESCE(SUM(amount), 0) AS total,
            COUNT(*) AS count
     FROM expenses
     WHERE timestamp >= ? AND timestamp <= ?
     GROUP BY category`,
    [startUtc, endUtc],
  );
}

/** Total amount + count per category since an ISO UTC timestamp string ('YYYY-MM-DD HH:MM:SS'). */
export async function getCategorySummarySince(
  sinceUtc: string,
): Promise<CategorySummaryRow[]> {
  const db = await getDb();
  return db.getAllAsync<CategorySummaryRow>(
    `SELECT category,
            COALESCE(SUM(amount), 0) AS total,
            COUNT(*) AS count
     FROM expenses
     WHERE timestamp >= ?
     GROUP BY category`,
    [sinceUtc],
  );
}

/** All expenses in a category, newest first. */
export async function getExpensesByCategory(
  category: string,
): Promise<Expense[]> {
  const db = await getDb();
  return db.getAllAsync<Expense>(
    `SELECT * FROM expenses WHERE category = ? ORDER BY timestamp DESC`,
    [category],
  );
}

/** Totals grouped by app_name within a category. */
export async function getAppBreakdown(
  category: string,
): Promise<AppBreakdownRow[]> {
  const db = await getDb();
  return db.getAllAsync<AppBreakdownRow>(
    `SELECT app_name,
            COALESCE(SUM(amount), 0) AS total,
            COUNT(*) AS count
     FROM expenses
     WHERE category = ?
     GROUP BY app_name
     ORDER BY total DESC`,
    [category],
  );
}

/** Most recent expenses. */
export async function getRecentExpenses(limit = 5): Promise<Expense[]> {
  const db = await getDb();
  return db.getAllAsync<Expense>(
    `SELECT * FROM expenses ORDER BY timestamp DESC LIMIT ?`,
    [limit],
  );
}

/** Delete an expense by ID. Returns true if a row was removed. */
export async function deleteExpense(id: number): Promise<boolean> {
  const db = await getDb();
  const result = await db.runAsync(`DELETE FROM expenses WHERE id = ?`, [id]);
  return result.changes > 0;
}

export interface DailySpendRow {
  day: string;
  total: number;
  count: number;
}

/** Daily spend totals for the last N days (UTC date buckets, ascending). */
export async function getDailySpendHeatmap(days = 84): Promise<DailySpendRow[]> {
  const db = await getDb();
  const offsetExpr = `-${Math.max(1, Math.floor(days))} days`;
  return db.getAllAsync<DailySpendRow>(
    `SELECT substr(timestamp, 1, 10) AS day,
            COALESCE(SUM(amount), 0) AS total,
            COUNT(*) AS count
     FROM expenses
     WHERE timestamp >= datetime('now', ?)
     GROUP BY substr(timestamp, 1, 10)
     ORDER BY day ASC`,
    [offsetExpr],
  );
}
