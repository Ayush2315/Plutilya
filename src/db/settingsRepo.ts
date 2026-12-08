import type * as SQLite from 'expo-sqlite';
import { openIdentityDb, openPlutilyaDb } from './dbClient';

let tableReady: Promise<void> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  const db = await openIdentityDb();
  tableReady ??= db.execAsync(
    'CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)',
  ).catch((error) => {
    tableReady = null;
    throw error;
  });
  await tableReady;
  return db;
}

/** Read a settings snapshot with a single SQLite call. */
export async function getSettings<K extends string>(...keys: K[]): Promise<Record<K, string | null>> {
  const values = Object.fromEntries(keys.map((key) => [key, null])) as Record<K, string | null>;
  if (keys.length === 0) return values;
  const db = await getDb();
  const params = keys.map(() => '?').join(', ');
  const rows = await db.getAllAsync<{ key: K; value: string | null }>(
    `SELECT key, value FROM app_settings WHERE key IN (${params})`,
    keys,
  );
  for (const { key, value } of rows) values[key] = value?.trim() ? value : null;
  return values;
}

/** Get a setting value by key, or null if missing/empty. */
export async function getSetting(key: string): Promise<string | null> {
  return readSetting(await getDb(), key);
}

export async function getLedgerSetting(key: string): Promise<string | null> {
  return readSetting(await openPlutilyaDb(), key);
}

async function readSetting(db: SQLite.SQLiteDatabase, key: string): Promise<string | null> {
  const rows = await db.getAllAsync<{ value: string | null }>(
    `SELECT value FROM app_settings WHERE key = ?`,
    [key],
  );
  const val = rows[0]?.value;
  return val && val.trim().length > 0 ? val : null;
}

/** Save or update a setting value by key. */
export async function setSetting(key: string, value: string): Promise<void> {
  await writeSetting(await getDb(), key, value);
}

export async function setLedgerSetting(key: string, value: string): Promise<void> {
  await writeSetting(await openPlutilyaDb(), key, value);
}

async function writeSetting(db: SQLite.SQLiteDatabase, key: string, value: string): Promise<void> {
  await db.runAsync(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}
