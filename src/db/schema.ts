import { Platform } from 'react-native';
import type * as SQLite from 'expo-sqlite';
import { LEDGER_OPERATION_SQL } from './ledgerSql';
import { LEDGER_PROJECTIONS_SQL, OPEN_BALANCE_SHARES_SQL, REBUILD_LEDGER_PROJECTIONS_SQL } from './ledgerProjections';
import { GROUP_ROSTER_SQL } from './groupRosterSql';
import { ITEM_PAYMENTS_SQL } from './itemPaymentsSql';
import { IDENTITY_DB_NAME, openNamedDatabase } from './dbClient';

const SCHEMA_VERSION = 9;

async function ensureColumns(
  db: SQLite.SQLiteDatabase,
  table: string,
  definitions: Record<string, string>,
): Promise<void> {
  const readColumns = () => db.getAllAsync<{ name: string }>(`PRAGMA table_xinfo(${table})`);
  const existing = new Set((await readColumns()).map(({ name }) => name));
  const missing = Object.entries(definitions).filter(([name]) => !existing.has(name));
  if (missing.length === 0) return;

  try {
    await db.execAsync(
      missing.map(([name, definition]) => `ALTER TABLE ${table} ADD COLUMN ${name} ${definition};`).join(' '),
    );
  } catch (error) {
    // A second browser tab may be migrating through the same SQLite connection.
    const current = new Set((await readColumns()).map(({ name }) => name));
    if (missing.some(([name]) => !current.has(name))) throw error;
  }
}

/**
 * Opens (or creates) the database and ensures all tables & safe migrations exist.
 * Call once at app startup.
 */
const initializations = new Map<string, Promise<SQLite.SQLiteDatabase>>();

export function initDatabase(name = IDENTITY_DB_NAME): Promise<SQLite.SQLiteDatabase> {
  let initialization = initializations.get(name);
  if (!initialization) {
    initialization = initializeSchema(name).catch((error) => {
      initializations.delete(name);
      throw error;
    });
    initializations.set(name, initialization);
  }
  return initialization;
}

async function initializeSchema(name: string): Promise<SQLite.SQLiteDatabase> {
  const db = await openNamedDatabase(name);

  const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const installedVersion = version?.user_version ?? 0;
  if (installedVersion >= SCHEMA_VERSION) return db;
  if (installedVersion >= 7) {
    await db.execAsync(`BEGIN IMMEDIATE;
      ${installedVersion === 7 ? `DROP TRIGGER IF EXISTS save_receipt; ${LEDGER_OPERATION_SQL}` : ''}
      ${OPEN_BALANCE_SHARES_SQL}
      PRAGMA user_version = ${SCHEMA_VERSION};
      COMMIT;`).catch(async (error) => { await db.execAsync('ROLLBACK').catch(() => {}); throw error; });
    return db;
  }
  if (installedVersion >= 5) {
    await installItemPayments(db);
    return db;
  }
  if (installedVersion >= 4) {
    await installLedgerProjections(db);
    await installItemPayments(db);
    return db;
  }

  if (Platform.OS !== 'web') {
    try {
      await db.execAsync('PRAGMA journal_mode = WAL;');
    } catch {
      // Ignore if WAL is unsupported on this SQLite engine
    }
  }

  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS expenses (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      amount            REAL    NOT NULL,
      merchant          TEXT    NOT NULL DEFAULT '',
      app_name          TEXT,
      category          TEXT    NOT NULL DEFAULT 'uncategorized',
      source            TEXT    NOT NULL CHECK (source IN ('sms','notification','ocr','manual')),
      timestamp         TEXT    NOT NULL DEFAULT (datetime('now')),
      notes             TEXT,
      paid_by_friend_id INTEGER REFERENCES friends(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS expense_items (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_id  INTEGER NOT NULL,
      item_name   TEXT    NOT NULL,
      unit_price  REAL    NOT NULL,
      quantity    REAL    NOT NULL DEFAULT 1,
      FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS friends (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT    NOT NULL,
      phone_number TEXT
    );

    CREATE TABLE IF NOT EXISTS groups (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS group_members (
      group_id  INTEGER NOT NULL,
      friend_id INTEGER NOT NULL,
      PRIMARY KEY (group_id, friend_id),
      FOREIGN KEY (group_id)  REFERENCES groups(id)  ON DELETE CASCADE,
      FOREIGN KEY (friend_id) REFERENCES friends(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS item_splits (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_item_id INTEGER NOT NULL,
      friend_id       INTEGER NOT NULL,
      share_quantity  REAL    NOT NULL DEFAULT 0,
      share_amount    REAL    NOT NULL DEFAULT 0,
      is_settled      INTEGER NOT NULL DEFAULT 0,
      direction       TEXT    NOT NULL DEFAULT 'owed_to_me',
      created_at      TEXT    DEFAULT (datetime('now')),
      settled_at      TEXT,
      FOREIGN KEY (expense_item_id) REFERENCES expense_items(id) ON DELETE CASCADE,
      FOREIGN KEY (friend_id)       REFERENCES friends(id)       ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key   TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS unlocked_achievements (
      id          TEXT PRIMARY KEY,
      unlocked_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS daily_checkins (
      day TEXT PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT    NOT NULL UNIQUE,
      display_name  TEXT    NOT NULL DEFAULT '',
      email         TEXT    NOT NULL UNIQUE,
      password_hash TEXT,
      auth_provider TEXT    NOT NULL CHECK (auth_provider IN ('email', 'google')),
      google_sub    TEXT,
      avatar_url    TEXT,
      created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    CREATE INDEX IF NOT EXISTS idx_expenses_timestamp ON expenses(timestamp);
    CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category);
    CREATE INDEX IF NOT EXISTS idx_expense_items_expense_id ON expense_items(expense_id);
    CREATE INDEX IF NOT EXISTS idx_item_splits_item_id ON item_splits(expense_item_id);
    CREATE INDEX IF NOT EXISTS idx_item_splits_friend_settled ON item_splits(friend_id, is_settled);
  `);

  // Upgrade older installations using one schema read per table.
  await ensureColumns(db, 'expenses', {
    paid_by_friend_id: 'INTEGER',
    payment_state: "TEXT NOT NULL DEFAULT 'paid'",
    created_by_user_id: 'INTEGER',
    is_immutable: 'INTEGER NOT NULL DEFAULT 0',
    sync_id: 'TEXT',
    synced_at: 'TEXT',
    remote_creator_id: 'TEXT',
    receipt_synced: 'INTEGER NOT NULL DEFAULT 0',
    personal_share: 'REAL',
  });
  await ensureColumns(db, 'groups', {
    sync_id: 'TEXT',
    remote_creator_id: 'TEXT',
  });
  await ensureColumns(db, 'group_members', {
    invite_status: "TEXT NOT NULL DEFAULT 'accepted'",
  });
  await ensureColumns(db, 'item_splits', {
    remote_split_id: 'TEXT',
    approval_status: "TEXT NOT NULL DEFAULT 'accepted'",
    direction: "TEXT NOT NULL DEFAULT 'owed_to_me'",
    created_at: 'TEXT',
    settled_at: 'TEXT',
    settlement_status: "TEXT NOT NULL DEFAULT 'unpaid'",
    claimed_paid_at: 'TEXT',
    claimed_by_label: 'TEXT',
    settlement_revision: 'TEXT',
  });
  await ensureColumns(db, 'friends', {
    username: 'TEXT',
    cloud_user_id: 'TEXT',
    connection_status: "TEXT NOT NULL DEFAULT 'accepted'",
    remote_request_id: 'TEXT',
    payment_qr_uri: 'TEXT',
    avatar_url: 'TEXT',
    bio: 'TEXT',
    is_public: 'INTEGER NOT NULL DEFAULT 1',
    reminder_count: 'INTEGER NOT NULL DEFAULT 0',
  });
  await ensureColumns(db, 'users', {
    phone_number: 'TEXT',
    payment_qr_uri: 'TEXT',
    bio: 'TEXT',
    is_public: 'INTEGER NOT NULL DEFAULT 1',
    email_verified: 'INTEGER NOT NULL DEFAULT 1',
    cloud_user_id: 'TEXT',
  });
  await ensureColumns(db, 'expense_items', {
    is_summary: 'INTEGER NOT NULL DEFAULT 0',
  });
  await db.execAsync(`
      UPDATE expenses SET personal_share = CASE WHEN paid_by_friend_id IS NULL
        THEN max(0, round(amount - (SELECT coalesce(sum(s.share_amount), 0) FROM item_splits s
          JOIN expense_items i ON i.id=s.expense_item_id WHERE i.expense_id=expenses.id AND s.direction='owed_to_me'), 2))
        ELSE (SELECT coalesce(sum(s.share_amount), 0) FROM item_splits s
          JOIN expense_items i ON i.id=s.expense_item_id WHERE i.expense_id=expenses.id AND s.direction='i_owe') END,
        receipt_synced = 0
      WHERE remote_creator_id IS NULL AND personal_share IS NULL AND EXISTS (
        SELECT 1 FROM item_splits s JOIN expense_items i ON i.id=s.expense_item_id WHERE i.expense_id=expenses.id);
    DROP TRIGGER IF EXISTS replace_local_splits;
    DROP TRIGGER IF EXISTS save_receipt;
    UPDATE item_splits SET settlement_status = 'paid' WHERE is_settled = 1 AND settlement_status = 'unpaid';
    UPDATE expenses SET timestamp = datetime(timestamp)
      WHERE (length(timestamp) <> 19 OR substr(timestamp, 11, 1) <> ' ')
      AND datetime(timestamp) IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_item_splits_status ON item_splits(settlement_status);
    CREATE INDEX IF NOT EXISTS idx_item_splits_remote_id ON item_splits(remote_split_id);
    CREATE INDEX IF NOT EXISTS idx_expenses_sync_id ON expenses(sync_id);
    CREATE INDEX IF NOT EXISTS idx_expenses_owner_synced_at ON expenses(created_by_user_id, synced_at);
    CREATE TABLE IF NOT EXISTS activity_events (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      remote_id    TEXT UNIQUE,
      event_type   TEXT NOT NULL,
      title        TEXT NOT NULL,
      body         TEXT NOT NULL DEFAULT '',
      actor_label  TEXT,
      related_id   TEXT,
      is_urgent    INTEGER NOT NULL DEFAULT 0,
      is_read      INTEGER NOT NULL DEFAULT 0,
      action_state TEXT NOT NULL DEFAULT 'none',
      created_at   TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_activity_urgent_read ON activity_events(is_urgent, is_read);

    ${LEDGER_OPERATION_SQL}
    PRAGMA user_version = 4;
  `);

  await installLedgerProjections(db);
  await installItemPayments(db);
  return db;
}

async function installItemPayments(db: SQLite.SQLiteDatabase) {
  await ensureColumns(db, 'expense_items', { line_index: 'INTEGER', payer_label: 'TEXT' });
  await ensureColumns(db, 'item_splits', { item_payment_id: 'INTEGER' });
  try {
    await db.execAsync(`BEGIN IMMEDIATE;
      ${ITEM_PAYMENTS_SQL}
      DROP VIEW IF EXISTS ledger_spending_source;
      ${LEDGER_PROJECTIONS_SQL}
      ${GROUP_ROSTER_SQL}
      DROP TRIGGER IF EXISTS save_receipt;
      DROP TRIGGER IF EXISTS replace_local_splits;
      DROP TRIGGER IF EXISTS replace_remote_receipt;
      ${LEDGER_OPERATION_SQL}
      ${OPEN_BALANCE_SHARES_SQL}
      DELETE FROM app_settings WHERE key = 'cloud_checkpoint_peer_splits';
      PRAGMA user_version = ${SCHEMA_VERSION};
      COMMIT;`);
  } catch (error) {
    await db.execAsync('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function installLedgerProjections(db: SQLite.SQLiteDatabase) {
  const paiseColumn = (column: string) => `INTEGER GENERATED ALWAYS AS (CAST(round(${column} * 100) AS INTEGER)) VIRTUAL`;
  await ensureColumns(db, 'expenses', { amount_paise: paiseColumn('amount'), personal_share_paise: paiseColumn('personal_share') });
  await ensureColumns(db, 'expense_items', { unit_price_paise: paiseColumn('unit_price') });
  await ensureColumns(db, 'item_splits', { share_paise: paiseColumn('share_amount') });
  try {
    await db.execAsync(`BEGIN IMMEDIATE;
      ${LEDGER_PROJECTIONS_SQL}
      ${REBUILD_LEDGER_PROJECTIONS_SQL}
      ${GROUP_ROSTER_SQL}
      PRAGMA user_version = 5;
      COMMIT;`);
  } catch (error) {
    await db.execAsync('ROLLBACK').catch(() => {});
    throw error;
  }
}
