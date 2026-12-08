/** Pure-TS helpers for Supabase URL validation and cross-device expense deduplication. */

export function sanitizeSupabaseUrl(raw: string): string | null {
  const trimmed = raw
    .trim()
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/+$/, '');
  if (!trimmed) return null;
  if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function makeLocalSyncId(expenseId: number, timestamp: string): string {
  const compactTs = timestamp.replace(/[^0-9]/g, '').slice(0, 14) || '0';
  return `plu_${expenseId}_${compactTs}`;
}

export interface RemoteExpenseRecord {
  sync_id: string;
  amount: number;
  merchant: string;
  app_name: string | null;
  category: string;
  source: string;
  notes: string | null;
  payment_state: 'paid' | 'unpaid';
  is_immutable: boolean;
  timestamp: string;
  deleted_at?: string | null;
  personal_share?: number | null;
}

export function filterNewRemoteExpenses(
  remote: RemoteExpenseRecord[],
  existingLocalSyncIds: Set<string>,
): RemoteExpenseRecord[] {
  const out: RemoteExpenseRecord[] = [];
  const seen = new Set<string>(existingLocalSyncIds);
  for (const r of remote) {
    if (!r.sync_id || seen.has(r.sync_id)) continue;
    seen.add(r.sync_id);
    out.push(r);
  }
  return out;
}
