import type * as SQLite from 'expo-sqlite';
import { notifyLedgerChanged, openPlutilyaDb } from './dbClient';
import type { Expense, ExpenseItem } from '../types/models';
import type { AddExpenseInput } from './expensesRepo';
import type { SplitInput } from './splitsRepo';
import type { ReceiptItemPaymentInput } from './itemPaymentsRepo';
import type { ItemSuggestion } from '../constants/itemCatalog';
import { createSalt } from '../utils/authValidation';
import { toSqliteUtc } from '../utils/dateUtils';
import { recordActivityEvent } from './activityRepo';

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  return openPlutilyaDb();
}

// ─── Item input for saving ───────────────────────────────────────────
export interface ItemInput {
  item_name: string;
  unit_price: number;
  quantity: number;
  payer_label?: string | null;
}

export type ReceiptSplitLine = Omit<SplitInput, 'expense_item_id'> & { item_index: number };

// ─── Save expense + items in one go ──────────────────────────────────
export async function saveExpenseWithItems(
  expenseInput: AddExpenseInput,
  items: ItemInput[],
  splitLines?: ReceiptSplitLine[],
  itemPayments?: ReceiptItemPaymentInput[],
): Promise<number> {
  const db = await getDb();
  const expenseId = await writeLedgerReceipt(db, expenseInput, items, undefined, undefined, false, splitLines, itemPayments);
  if (expenseId === null) throw new Error('Could not save this expense.');
  notifyLedgerChanged();
  await recordActivityEvent({
    eventType: 'expense_logged',
    title: `Logged ${expenseInput.merchant || 'expense'}`,
    body: `₹${expenseInput.amount.toFixed(2)} · ${expenseInput.category}`,
    relatedId: String(expenseId),
  }, db).catch(() => {});
  return expenseId;
}

export async function writeLedgerReceipt(
  db: SQLite.SQLiteDatabase,
  input: AddExpenseInput,
  items: ItemInput[],
  syncId = `plu_${createSalt()}`,
  timestamp = toSqliteUtc(new Date()),
  fromCloud = false,
  splitLines?: ReceiptSplitLine[],
  itemPayments?: ReceiptItemPaymentInput[],
  replacement?: { id: number; expected: object },
): Promise<number | null> {
  const payload = {
    ...input,
    sync_id: syncId,
    timestamp,
    from_cloud: fromCloud ? 1 : 0,
    source: input.source ?? 'manual',
    payment_state: input.payment_state ?? 'paid',
    is_immutable: input.is_immutable ? 1 : 0,
    items: splitLines && items.length === 0
      ? [{ item_name: input.merchant, unit_price: input.amount, quantity: 1, is_summary: 1 }]
      : items,
    split_lines: splitLines,
    item_payments: itemPayments,
    replacement,
  };
  await db.runAsync(`INSERT INTO ledger_operations (kind, payload) VALUES ('receipt', ?)`, [JSON.stringify(payload)]);
  const expense = await db.getFirstAsync<{ id: number }>('SELECT id FROM expenses WHERE sync_id = ?', [syncId]);
  return expense?.id ?? null;
}

// ─── Get a single expense ────────────────────────────────────────────
export async function getExpenseById(id: number): Promise<Expense | null> {
  const db = await getDb();
  const rows = await db.getAllAsync<Expense>(
    `SELECT * FROM expenses WHERE id = ?`,
    [id],
  );
  return rows[0] ?? null;
}

// ─── Get items for an expense ────────────────────────────────────────
export async function getItemsByExpenseId(
  expenseId: number,
): Promise<ExpenseItem[]> {
  const db = await getDb();
  return db.getAllAsync<ExpenseItem>(
    `SELECT * FROM expense_items i WHERE expense_id = ?
       AND (is_summary = 0 OR NOT EXISTS (
         SELECT 1 FROM expense_items WHERE expense_id = i.expense_id AND is_summary = 0
       ))
     ORDER BY id ASC`,
    [expenseId],
  );
}

// ─── Distinct past items for autocomplete ────────────────────────────
export async function getDistinctPastItems(): Promise<ItemSuggestion[]> {
  const db = await getDb();
  return db.getAllAsync<ItemSuggestion>(
    `SELECT item_name AS name, unit_price AS defaultPrice
     FROM (SELECT id, item_name, unit_price FROM expense_items ORDER BY id DESC LIMIT 800)
     GROUP BY item_name, unit_price
     ORDER BY MAX(id) DESC LIMIT 200`,
  );
}
