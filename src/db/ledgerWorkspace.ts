import type { SQLiteDatabase } from 'expo-sqlite';
import { isLedgerSelected, ledgerName, notifyLedgerChanged, selectLedger } from './dbClient';
import { initDatabase } from './schema';
import { writeLedgerReceipt, type ItemInput } from './itemsRepo';
import type { Expense } from '../types/models';
import { createSalt } from '../utils/authValidation';

type SqlValue = string | number | null;
type Row = Record<string, SqlValue>;

/** Copy fixed schema columns in bounded chunks. Source IDs survive the upgrade. */
async function copyRows(
  source: SQLiteDatabase,
  target: SQLiteDatabase,
  table: string,
  sql: string,
  owner: number | null,
) {
  const columns = (await source.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`))
    .map(({ name }) => name);
  const expressions = columns.map((name) => `json_extract(record.value, '$."${name}"')`);
  for (let offset = 0; ; offset += 100) {
    const rows = await source.getAllAsync<Row>(`${sql} LIMIT 100 OFFSET ?`, [owner, offset]);
    if (!rows.length) return;
    await target.runAsync(
      `INSERT OR IGNORE INTO ${table} (${columns.join(', ')})
       SELECT ${expressions.join(', ')} FROM json_each(?) AS record`,
      [JSON.stringify(rows)],
    );
    if (rows.length < 100) return;
  }
}

async function migrateLegacyLedger(target: SQLiteDatabase, userId: number | null) {
  const marker = await target.getFirstAsync('SELECT value FROM app_settings WHERE key = ?', ['legacy_ledger_copied']);
  if (marker) return;
  const source = await initDatabase();
  const ledger = `WITH owned AS (
    SELECT * FROM expenses
    WHERE created_by_user_id IS ?1
      AND (?1 IS NOT NULL OR (remote_creator_id IS NULL AND sync_id IS NULL))
  ),
  contact_ids AS (
    SELECT paid_by_friend_id AS id FROM owned WHERE paid_by_friend_id IS NOT NULL
    UNION SELECT s.friend_id FROM item_splits s
      JOIN expense_items i ON i.id = s.expense_item_id JOIN owned e ON e.id = i.expense_id
  )`;
  // Retain linked contact names for old receipts. Rebuild cloud links from the
  // account's own friend requests because the combined database had no contact owner.
  await copyRows(source, target, 'friends', `${ledger}
    SELECT f.id, f.name, NULL AS phone_number, NULL AS username, NULL AS cloud_user_id,
      'accepted' AS connection_status, NULL AS remote_request_id, NULL AS payment_qr_uri,
      NULL AS avatar_url, NULL AS bio, 0 AS is_public, f.reminder_count
    FROM friends f JOIN contact_ids c ON c.id = f.id ORDER BY f.id`, userId);
  await copyRows(source, target, 'expenses', `${ledger} SELECT * FROM owned ORDER BY id`, userId);
  await copyRows(source, target, 'expense_items', `${ledger}
    SELECT i.* FROM expense_items i JOIN owned e ON e.id = i.expense_id ORDER BY i.id`, userId);
  await copyRows(source, target, 'item_splits', `${ledger}
    SELECT s.* FROM item_splits s JOIN expense_items i ON i.id = s.expense_item_id
      JOIN owned e ON e.id = i.expense_id ORDER BY s.id`, userId);
  await target.runAsync('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)', ['legacy_ledger_copied', '1']);
}

export async function openLedgerWorkspace(userId: number | null): Promise<SQLiteDatabase> {
  const db = await initDatabase(ledgerName(userId));
  await migrateLegacyLedger(db, userId);
  return db;
}

export async function activateLedgerWorkspace(userId: number | null, isGuest: boolean): Promise<void> {
  if (userId === null && !isGuest) {
    selectLedger(null);
    return;
  }
  const name = ledgerName(userId);
  if (isLedgerSelected(name)) return;
  await openLedgerWorkspace(userId);
  selectLedger(name);
}

/** Copy guest expenses and receipt lines on request. The guest ledger stays available. */
export async function importGuestReceipts(userId: number): Promise<number> {
  const [guest, account] = await Promise.all([openLedgerWorkspace(null), openLedgerWorkspace(userId)]);
  let imported = 0;
  let after = 0;
  for (;;) {
    const expenses = await guest.getAllAsync<Expense>('SELECT * FROM expenses WHERE id > ? ORDER BY id LIMIT 100', [after]);
    if (!expenses.length) break;
    for (const expense of expenses) {
      after = expense.id;
      if (!expense.sync_id) {
        await guest.runAsync('UPDATE expenses SET sync_id = ? WHERE id = ? AND sync_id IS NULL', [
          `plu_${createSalt()}`, expense.id,
        ]);
      }
      const reference = await guest.getFirstAsync<{ sync_id: string }>('SELECT sync_id FROM expenses WHERE id = ?', [expense.id]);
      if (!reference?.sync_id) continue;
      const syncId = `guest_${reference.sync_id}`;
      const exists = await account.getFirstAsync(
        'SELECT sync_id FROM expenses WHERE sync_id = ? UNION SELECT sync_id FROM expense_deletions WHERE sync_id = ?',
        [syncId, syncId],
      );
      if (exists) continue;
      const items = await guest.getAllAsync<ItemInput>(
        'SELECT item_name, unit_price, quantity FROM expense_items WHERE expense_id = ? ORDER BY id', [expense.id],
      );
      const id = await writeLedgerReceipt(account, {
        amount: expense.amount,
        merchant: expense.merchant,
        category: expense.category,
        app_name: expense.app_name,
        notes: expense.notes,
        source: expense.source,
        payment_state: expense.payment_state,
        is_immutable: expense.is_immutable === 1,
        created_by_user_id: userId,
      }, items, syncId, expense.timestamp);
      if (id !== null) imported++;
    }
  }
  if (imported) notifyLedgerChanged();
  return imported;
}
