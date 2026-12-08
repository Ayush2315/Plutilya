import { openPlutilyaDb } from './dbClient';
import { READ_OPEN_BALANCE_BILLS_SQL, READ_OPEN_BALANCES_SQL, READ_SPENDING_TOTAL_SQL } from './ledgerProjections';
import type { Expense, SplitDirection, SplitSettlementStatus } from '../types/models';

export type SpendingRange = { startUtc: string; endUtc: string };
export type SpendingCursor = { timestamp: string; id: number };
export type SpendingExpense = Expense & { share_paise: number };

export async function getSpendingTotal(range: SpendingRange): Promise<number> {
  const db = await openPlutilyaDb();
  const row = await db.getFirstAsync<{ paise: number }>(READ_SPENDING_TOTAL_SQL, [range.startUtc, range.endUtc]);
  return (row?.paise ?? 0) / 100;
}

export async function getSpendingPage({ limit, before, range }: {
  limit: number;
  before?: SpendingCursor;
  range?: SpendingRange;
}): Promise<SpendingExpense[]> {
  const db = await openPlutilyaDb();
  return db.getAllAsync<SpendingExpense>(`SELECT e.*, s.share_paise FROM ledger_spending s
    JOIN expenses e ON e.id = s.expense_id
    WHERE 1 ${range ? 'AND s.timestamp BETWEEN ? AND ?' : ''}
      ${before ? 'AND (s.timestamp, s.expense_id) < (?, ?)' : ''}
    ORDER BY s.timestamp DESC, s.expense_id DESC LIMIT ?`, [
    ...(range ? [range.startUtc, range.endUtc] : []),
    ...(before ? [before.timestamp, before.id] : []),
    limit,
  ]);
}

export type OutstandingFriend = {
  friend_id: number;
  friend_name: string;
  owed_paise: number;
  owe_paise: number;
  pending_owed_paise: number;
  pending_owe_paise: number;
};

export async function getOutstandingBalances() {
  const db = await openPlutilyaDb();
  const rows = await db.getAllAsync<OutstandingFriend>(READ_OPEN_BALANCES_SQL);
  const totals = { owePaise: 0, owedPaise: 0, pendingOwePaise: 0, pendingOwedPaise: 0 };
  for (const row of rows) {
    totals.owePaise += row.owe_paise;
    totals.owedPaise += row.owed_paise;
    totals.pendingOwePaise += row.pending_owe_paise;
    totals.pendingOwedPaise += row.pending_owed_paise;
  }
  return { rows, ...totals };
}

export type OutstandingBill = {
  expense_id: number;
  merchant: string;
  direction: SplitDirection;
  approval_status: 'accepted' | 'pending';
  settlement_status: SplitSettlementStatus;
  share_paise: number;
};

export async function getOutstandingBills(friendId: number): Promise<OutstandingBill[]> {
  const db = await openPlutilyaDb();
  return db.getAllAsync<OutstandingBill>(READ_OPEN_BALANCE_BILLS_SQL, [friendId]);
}
