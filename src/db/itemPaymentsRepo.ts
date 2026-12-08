import type * as SQLite from 'expo-sqlite';
import { notifyLedgerChanged, openPlutilyaDb } from './dbClient';
import type { SplitApprovalStatus, SplitSettlementStatus } from '../types/models';

export interface ReceiptItemPaymentInput {
  item_index: number;
  payer_friend_id: number | null;
  debtor_friend_id: number | null;
  payer_label: string;
  debtor_label: string;
  share_quantity: number;
  share_amount: number;
}

export type ItemPaymentAction = 'claim' | 'confirm' | 'decline';
export type ItemPaymentRole = 'payer' | 'debtor' | 'self' | 'observer';

export interface ItemPayment {
  id: number;
  expense_item_id: number;
  item_name: string;
  payer_label: string;
  debtor_label: string;
  share_quantity: number;
  share_amount: number;
  your_role: ItemPaymentRole;
  self_paid: number;
  approval_status: SplitApprovalStatus;
  needs_response: number;
  settlement_status: SplitSettlementStatus;
  can_confirm: number;
  offline_debtor: number;
  cloud_id: string | null;
  payer_online: number;
  query_text: string | null;
  query_reply: string | null;
}

export interface CloudItemPayment {
  id: string;
  expense_sync_id: string;
  creator_id: string;
  line_index: number;
  payer_id: string | null;
  debtor_id: string | null;
  payer_ref: string;
  debtor_ref: string;
  payer_label: string;
  debtor_label: string;
  share_quantity: number;
  share_amount: number;
  payer_approval: SplitApprovalStatus;
  debtor_approval: SplitApprovalStatus;
  settlement_status: SplitSettlementStatus;
  claimed_paid_at: string | null;
  settled_at: string | null;
  query_text: string | null;
  query_reply: string | null;
  updated_at: string;
}

export async function getItemPayments(expenseId: number): Promise<ItemPayment[]> {
  const db = await openPlutilyaDb();
  return db.getAllAsync<ItemPayment>(`SELECT p.*, i.item_name FROM expense_item_payments p
    JOIN expense_items i ON i.id = p.expense_item_id WHERE i.expense_id = ? ORDER BY i.id, p.id`, [expenseId]);
}

export function itemPaymentApproval(payment: CloudItemPayment): SplitApprovalStatus {
  if (payment.payer_approval === 'declined' || payment.debtor_approval === 'declined') return 'declined';
  return payment.payer_approval === 'accepted' && payment.debtor_approval === 'accepted' ? 'accepted' : 'pending';
}

export function needsItemApproval(payment: CloudItemPayment, actor: string) {
  return itemPaymentApproval(payment) === 'pending' && (
    (payment.debtor_id === actor && payment.debtor_approval === 'pending') ||
    (payment.payer_id === actor && payment.payer_approval === 'pending')
  );
}

export async function applyItemPaymentStatus(db: SQLite.SQLiteDatabase, payment: CloudItemPayment, actor: string) {
  await db.runAsync(`UPDATE expense_item_payments SET approval_status = ?, needs_response = ?, settlement_status = ?, claimed_paid_at = ?, settled_at = ?,
    payer_online = ?, query_text = ?, query_reply = ?, cloud_updated_at = ?
    WHERE cloud_id = ? AND (cloud_updated_at IS NULL OR cloud_updated_at <= ?)`, [
    itemPaymentApproval(payment), Number(needsItemApproval(payment, actor)), payment.settlement_status,
    payment.claimed_paid_at, payment.settled_at, Number(payment.payer_id !== null), payment.query_text, payment.query_reply,
    payment.updated_at, payment.id, payment.updated_at,
  ]);
}

export async function updateLocalItemPayment(id: number, action: ItemPaymentAction, db: SQLite.SQLiteDatabase) {
  const result = await db.runAsync(`UPDATE expense_item_payments SET
    settlement_status = CASE ?1 WHEN 'claim' THEN 'pending_confirmation' WHEN 'confirm' THEN 'paid' ELSE 'unpaid' END,
    claimed_paid_at = CASE WHEN ?1 = 'claim' THEN datetime('now') END,
    settled_at = CASE WHEN ?1 = 'confirm' THEN datetime('now') END
    WHERE id = ?2 AND cloud_id IS NULL AND approval_status = 'accepted'
      AND your_role <> 'self' AND (
        (?1 = 'claim' AND your_role = 'debtor' AND settlement_status = 'unpaid')
        OR (?1 = 'confirm' AND can_confirm = 1 AND (offline_debtor = 1 OR settlement_status = 'pending_confirmation') AND settlement_status <> 'paid')
        OR (?1 = 'decline' AND can_confirm = 1 AND settlement_status = 'pending_confirmation')
      )`, [action, id]);
  if (!result.changes) throw new Error('This item payment is no longer available for that action.');
  notifyLedgerChanged();
}
