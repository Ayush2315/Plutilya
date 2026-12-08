import type * as SQLite from 'expo-sqlite';
import { notifyLedgerChanged, openPlutilyaDb } from './dbClient';
import { recordActivityEvent } from './activityRepo';
import { saveExpenseWithItems } from './itemsRepo';
import type { SpendingExpense } from './spendingRepo';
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
  personal_share?: number | null;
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
  return saveExpenseWithItems(input, []);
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
              COALESCE(SUM(share_paise), 0) / 100.0 AS total,
              COUNT(*) AS count
       FROM ledger_spending
       WHERE strftime('%Y-%m', timestamp) = ?
       GROUP BY category`,
      [monthFilter],
    );
  }
  return db.getAllAsync<CategorySummaryRow>(
    `SELECT category,
            COALESCE(SUM(share_paise), 0) / 100.0 AS total,
            COUNT(*) AS count
     FROM ledger_spending GROUP BY category`,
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
            COALESCE(SUM(share_paise), 0) / 100.0 AS total,
            COUNT(*) AS count
     FROM ledger_spending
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
            COALESCE(SUM(share_paise), 0) / 100.0 AS total,
            COUNT(*) AS count
     FROM ledger_spending
     WHERE timestamp >= ?
     GROUP BY category`,
    [sinceUtc],
  );
}

/** All expenses in a category, newest first. */
export async function getExpensesByCategory(
  category: string,
): Promise<SpendingExpense[]> {
  const db = await getDb();
  return db.getAllAsync<SpendingExpense>(
    `SELECT e.*, s.share_paise FROM ledger_spending s JOIN expenses e ON e.id = s.expense_id
     WHERE s.category = ? ORDER BY s.timestamp DESC, s.expense_id DESC`,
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
            COALESCE(SUM(s.share_paise), 0) / 100.0 AS total,
            COUNT(*) AS count
     FROM ledger_spending s JOIN expenses e ON e.id = s.expense_id
     WHERE s.category = ?
     GROUP BY app_name
     ORDER BY total DESC`,
    [category],
  );
}

/** Most recent expenses. */
export async function getRecentExpenses(limit = 5, offset = 0, range?: { startUtc: string; endUtc: string }): Promise<Expense[]> {
  const db = await getDb();
  return db.getAllAsync<Expense>(
    `SELECT * FROM expenses WHERE remote_creator_id IS NULL ${range ? 'AND timestamp BETWEEN ? AND ?' : ''}
     ORDER BY timestamp DESC, id DESC LIMIT ? OFFSET ?`,
    range ? [range.startUtc, range.endUtc, limit, offset] : [limit, offset],
  );
}

/** Delete an expense by ID. Returns true if a row was removed. */
export async function deleteExpense(id: number): Promise<boolean> {
  const db = await getDb();
  const result = await db.runAsync(
    `DELETE FROM expenses WHERE id = ? AND remote_creator_id IS NULL`, [id],
  );
  if (!result.changes) return false;
  notifyLedgerChanged();
  await recordActivityEvent({
    eventType: 'settlement',
    title: 'Expense removed',
    body: 'The expense and its shares were removed from this ledger.',
  }, db).catch(() => {});
  return true;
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
    `SELECT day, total_paise / 100.0 AS total, receipts AS count
     FROM ledger_day_spending WHERE day >= date('now', ?) ORDER BY day ASC`,
    [offsetExpr],
  );
}
