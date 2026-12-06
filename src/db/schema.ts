import { Platform } from 'react-native';
import type * as SQLite from 'expo-sqlite';
import { openPlutilyaDb } from './dbClient';

async function ensureColumn(
  db: SQLite.SQLiteDatabase,
  table: string,
  column: string,
  definition: string,
): Promise<void> {
  const cols = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === column)) {
    await db.execAsync(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

/**
 * Opens (or creates) the database and ensures all tables & safe migrations exist.
 * Call once at app startup.
 */
export async function initDatabase(): Promise<SQLite.SQLiteDatabase> {
  const db = await openPlutilyaDb();

  if (Platform.OS !== 'web') {
    try {
      await db.execAsync('PRAGMA journal_mode = WAL;');
    } catch {
      // Ignore if WAL is unsupported on this SQLite engine
    }
  }

  await db.execAsync(`
    PRAGMA foreign_keys = ON;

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

  // Safe migrations for databases created in earlier milestones
  await ensureColumn(db, 'expenses', 'paid_by_friend_id', 'INTEGER');
  await ensureColumn(db, 'expenses', 'payment_state', "TEXT NOT NULL DEFAULT 'paid'");
  await ensureColumn(db, 'expenses', 'created_by_user_id', 'INTEGER');
  await ensureColumn(db, 'expenses', 'is_immutable', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumn(db, 'expenses', 'sync_id', 'TEXT');
  await ensureColumn(db, 'expenses', 'synced_at', 'TEXT');
  await ensureColumn(db, 'expenses', 'remote_creator_id', 'TEXT');
  await ensureColumn(db, 'groups', 'sync_id', 'TEXT');
  await ensureColumn(db, 'groups', 'remote_creator_id', 'TEXT');
  await ensureColumn(db, 'item_splits', 'remote_split_id', 'TEXT');
  await ensureColumn(db, 'item_splits', 'approval_status', "TEXT NOT NULL DEFAULT 'accepted'");
  await ensureColumn(db, 'friends', 'username', 'TEXT');
  await ensureColumn(db, 'friends', 'cloud_user_id', 'TEXT');
  await ensureColumn(db, 'friends', 'connection_status', "TEXT NOT NULL DEFAULT 'accepted'");
  await ensureColumn(db, 'friends', 'remote_request_id', 'TEXT');
  await ensureColumn(db, 'friends', 'payment_qr_uri', 'TEXT');
  await ensureColumn(db, 'friends', 'avatar_url', 'TEXT');
  await ensureColumn(db, 'friends', 'bio', 'TEXT');
  await ensureColumn(db, 'friends', 'is_public', 'INTEGER NOT NULL DEFAULT 1');
  await ensureColumn(db, 'friends', 'reminder_count', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumn(db, 'users', 'phone_number', 'TEXT');
  await ensureColumn(db, 'users', 'payment_qr_uri', 'TEXT');
  await ensureColumn(db, 'users', 'bio', 'TEXT');
  await ensureColumn(db, 'users', 'is_public', 'INTEGER NOT NULL DEFAULT 1');
  await ensureColumn(db, 'users', 'email_verified', 'INTEGER NOT NULL DEFAULT 1');
  await ensureColumn(db, 'users', 'cloud_user_id', 'TEXT');
  await ensureColumn(db, 'item_splits', 'direction', "TEXT NOT NULL DEFAULT 'owed_to_me'");
  await ensureColumn(db, 'item_splits', 'created_at', 'TEXT');
  await ensureColumn(db, 'item_splits', 'settled_at', 'TEXT');
  await ensureColumn(db, 'item_splits', 'settlement_status', "TEXT NOT NULL DEFAULT 'unpaid'");
  await ensureColumn(db, 'item_splits', 'claimed_paid_at', 'TEXT');
  await ensureColumn(db, 'item_splits', 'claimed_by_label', 'TEXT');
  await db.execAsync(`
    UPDATE item_splits SET settlement_status = 'paid' WHERE is_settled = 1 AND settlement_status = 'unpaid';
    CREATE INDEX IF NOT EXISTS idx_item_splits_status ON item_splits(settlement_status);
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
  `);

  return db;
}
