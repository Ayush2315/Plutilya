// ─── Expense Source ──────────────────────────────────────────────────
export type ExpenseSource = 'sms' | 'notification' | 'ocr' | 'manual';

export type SplitDirection = 'owed_to_me' | 'i_owe';

export type ExpensePaymentState = 'paid' | 'unpaid';

export type SplitSettlementStatus = 'unpaid' | 'pending_confirmation' | 'paid';

export type SplitApprovalStatus = 'pending' | 'accepted' | 'declined';

export type FriendConnectionStatus = 'accepted' | 'pending_sent' | 'pending_received' | 'declined' | 'group_only';

export type ActivityEventType =
  | 'friend_request'
  | 'expense_toward_you'
  | 'group_invite'
  | 'expense_logged'
  | 'split_sent'
  | 'settlement'
  | 'friend_approved'
  | 'sync';

// ─── Expenses ────────────────────────────────────────────────────────
export interface Expense {
  id: number;
  amount: number;
  merchant: string;
  app_name: string | null;
  category: string;
  source: ExpenseSource;
  timestamp: string; // UTC 'YYYY-MM-DD HH:MM:SS' or ISO 8601
  notes: string | null;
  paid_by_friend_id?: number | null;
  payment_state?: ExpensePaymentState;
  created_by_user_id?: number | null;
  is_immutable?: boolean | number;
  remote_creator_id?: string | null;
  sync_id?: string | null;
  personal_share?: number | null;
}

// ─── Expense Items (line items on a receipt) ─────────────────────────
export interface ExpenseItem {
  id: number;
  expense_id: number;
  item_name: string;
  unit_price: number;
  quantity: number;
  payer_label?: string | null;
  is_summary?: number;
}

// ─── Friends ─────────────────────────────────────────────────────────
export interface Friend {
  id: number;
  name: string;
  phone_number: string | null;
  username?: string | null;
  cloud_user_id?: string | null;
  connection_status?: FriendConnectionStatus;
  remote_request_id?: string | null;
  payment_qr_uri?: string | null;
  avatar_url?: string | null;
  bio?: string | null;
  is_public?: number;
  reminder_count?: number;
}

// ─── Groups ──────────────────────────────────────────────────────────
export interface Group {
  id: number;
  name: string;
  created_at: string; // ISO 8601
  remote_creator_id?: string | null;
}

// ─── Group Members (junction) ────────────────────────────────────────
export interface GroupMember {
  group_id: number;
  friend_id: number;
}

// ─── Item Splits ─────────────────────────────────────────────────────
export interface ItemSplit {
  id: number;
  expense_item_id: number;
  friend_id: number;
  share_quantity: number;
  share_amount: number;
  is_settled: boolean; // stored as INTEGER 0/1 in SQLite
  settlement_status?: SplitSettlementStatus;
  approval_status?: SplitApprovalStatus;
  claimed_paid_at?: string | null;
  claimed_by_label?: string | null;
  direction?: SplitDirection;
  created_at?: string | null;
  settled_at?: string | null;
}
