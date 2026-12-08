import { notifyLedgerChanged, openPlutilyaDb } from './dbClient';
import type { AddExpenseInput } from './expensesRepo';
import { writeLedgerReceipt, type ItemInput, type ReceiptSplitLine } from './itemsRepo';
import type { ReceiptItemPaymentInput } from './itemPaymentsRepo';
import type { Expense, ExpenseItem, Friend } from '../types/models';
import type { SplitAssignments } from '../services/splitEngine';

export type ExpenseDetailsInput = Pick<AddExpenseInput, 'merchant' | 'category' | 'app_name' | 'notes'>;

export interface ExpenseDraft {
  details: AddExpenseInput;
  items: ItemInput[];
  splitLines?: ReceiptSplitLine[];
  itemPayments?: ReceiptItemPaymentInput[];
}

export interface ExpenseEditSeed {
  expense: Expense;
  items: ExpenseItem[];
  shared: boolean;
  locked: boolean;
  includeMe: boolean;
  selected: number[];
  assignments: SplitAssignments;
  itemPayers: Partial<Record<number, 'you' | number>>;
}

export function expenseEditSnapshot(expense: Expense) {
  return {
    amount: expense.amount, merchant: expense.merchant, category: expense.category, app_name: expense.app_name,
    notes: expense.notes, payment_state: expense.payment_state ?? 'paid', is_immutable: Boolean(expense.is_immutable),
  };
}

export async function getExpenseEditSeed(id: number, ownerId: number | null): Promise<ExpenseEditSeed | null> {
  const db = await openPlutilyaDb();
  const expense = await db.getFirstAsync<Expense>(
    'SELECT * FROM expenses WHERE id = ? AND created_by_user_id IS ? AND remote_creator_id IS NULL', [id, ownerId],
  );
  if (!expense) return null;

  const [items, payments, legacy, friends] = await Promise.all([
    db.getAllAsync<ExpenseItem>('SELECT * FROM expense_items WHERE expense_id = ? AND is_summary = 0 ORDER BY id', [id]),
    db.getAllAsync<{
      expense_item_id: number; payer_friend_id: number | null; debtor_friend_id: number | null;
      counterparty_id: number | null; payer_label: string; debtor_label: string; your_role: 'payer' | 'debtor' | 'self' | 'observer';
      self_paid: number; share_quantity: number; settlement_status: string; query_text: string | null; query_reply: string | null;
    }>(`SELECT p.* FROM expense_item_payments p JOIN expense_items i ON i.id = p.expense_item_id WHERE i.expense_id = ?`, [id]),
    db.getAllAsync<{
      expense_item_id: number; friend_id: number; direction: 'i_owe' | 'owed_to_me'; share_amount: number; settlement_status: string;
    }>(`SELECT s.* FROM item_splits s JOIN expense_items i ON i.id = s.expense_item_id
      WHERE i.expense_id = ? AND s.item_payment_id IS NULL`, [id]),
    db.getAllAsync<Pick<Friend, 'id' | 'name'>>("SELECT id, name FROM friends WHERE connection_status = 'accepted'"),
  ]);
  const friendIds = new Set(friends.map((friend) => friend.id));
  const byName = new Map<string, number | undefined>();
  for (const friend of friends) byName.set(friend.name, byName.has(friend.name) ? undefined : friend.id);
  const selected = new Set<number>();
  const itemPayers: ExpenseEditSeed['itemPayers'] = {};
  const assignments: SplitAssignments = {};
  let includeMe = !payments.length && (!legacy.length || (expense.personal_share ?? expense.amount) > 0);
  let locked = payments.some((p) => (!p.self_paid && p.settlement_status !== 'unpaid') || (p.query_text && !p.query_reply))
    || legacy.some((p) => p.settlement_status !== 'unpaid');

  const available = (friendId: number | null, label: string) => {
    if (friendId !== null) return friendIds.has(friendId) ? friendId : undefined;
    return byName.get(label);
  };

  for (const p of payments) {
    const selfPayer = p.your_role === 'payer' || p.your_role === 'self';
    const selfDebtor = p.your_role === 'debtor' || p.your_role === 'self';
    const payer = selfPayer ? 'you' : available(p.payer_friend_id ?? (selfDebtor ? p.counterparty_id : null), p.payer_label);
    const debtor = selfDebtor ? 'ME' : available(p.debtor_friend_id ?? (selfPayer ? p.counterparty_id : null), p.debtor_label);
    if (payer === undefined || debtor === undefined) { locked = true; continue; }
    itemPayers[p.expense_item_id] = payer;
    (assignments[p.expense_item_id] ??= {})[debtor] = p.share_quantity;
    if (debtor === 'ME') includeMe = true;
    else selected.add(debtor);
  }

  const itemsById = new Map(items.map((item) => [item.id, item]));
  for (const share of legacy) {
    if (!friendIds.has(share.friend_id)) { locked = true; continue; }
    selected.add(share.friend_id);
    const item = itemsById.get(share.expense_item_id);
    if (!item) continue;
    const weights = assignments[item.id] ??= {};
    if (share.direction === 'i_owe') {
      itemPayers[item.id] = share.friend_id;
      weights.ME = share.share_amount;
      weights[share.friend_id] = Math.max(0, item.unit_price * item.quantity - share.share_amount);
    } else weights[share.friend_id] = share.share_amount;
  }
  if (legacy.length && !expense.paid_by_friend_id && includeMe) {
    for (const item of items) {
      const weights = assignments[item.id] ??= {};
      weights.ME = Math.max(0, item.unit_price * item.quantity - Object.values(weights).reduce((sum, weight) => sum + weight, 0));
    }
  }
  return { expense, items, shared: Boolean(payments.length || legacy.length), locked, includeMe, selected: [...selected], assignments, itemPayers };
}

export async function saveLocalExpenseDetails(expense: Expense, ownerId: number | null, details: ExpenseDetailsInput) {
  const db = await openPlutilyaDb();
  const changed = await db.runAsync(`UPDATE expenses SET merchant = ?, category = ?, app_name = ?, notes = ?
    WHERE id = ? AND remote_creator_id IS NULL AND created_by_user_id IS ?
      AND ((merchant = ? AND category = ? AND app_name IS ? AND notes IS ?) OR
        (merchant = ? AND category = ? AND app_name IS ? AND notes IS ?))`, [
    details.merchant, details.category, details.app_name ?? null, details.notes ?? null, expense.id, ownerId,
    expense.merchant, expense.category, expense.app_name, expense.notes,
    details.merchant, details.category, details.app_name ?? null, details.notes ?? null,
  ]);
  if (!changed.changes) throw new Error('This receipt changed. Reopen it to edit the latest version.');
  notifyLedgerChanged();
  return expense.id;
}

export async function replaceLocalExpense(expense: Expense, draft: ExpenseDraft, revisionKey: string) {
  const db = await openPlutilyaDb();
  const id = await writeLedgerReceipt(db, draft.details, draft.items, revisionKey, expense.timestamp, false,
    draft.splitLines, draft.itemPayments, { id: expense.id, expected: expenseEditSnapshot(expense) });
  if (id === null) throw new Error('Could not save the updated receipt.');
  notifyLedgerChanged();
  return id;
}
