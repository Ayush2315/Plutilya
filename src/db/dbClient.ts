import { Platform } from 'react-native';
import * as SQLite from 'expo-sqlite';

const PRIMARY_DB_NAME = 'plutilya.db';

let _dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let _resolvedDb: SQLite.SQLiteDatabase | null = null;
let _isSecondaryTab = false;
let _unloadHooked = false;

export function isSecondaryTabDb(): boolean {
  return _isSecondaryTab;
}

function isOpfsLockError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('createSyncAccessHandle') ||
    msg.includes('Access Handle') ||
    msg.includes('NoModificationAllowedError')
  );
}

function hookWebUnloadRelease(): void {
  if (_unloadHooked || Platform.OS !== 'web' || typeof window === 'undefined') return;
  _unloadHooked = true;
  const release = () => {
    if (_resolvedDb) {
      const db = _resolvedDb;
      _resolvedDb = null;
      _dbPromise = null;
      void db.closeAsync().catch(() => {});
    }
  };
  window.addEventListener('pagehide', release);
  window.addEventListener('beforeunload', release);
}

async function openAndProbe(dbName: string): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync(dbName);
  // Trigger actual OPFS SyncAccessHandle acquisition immediately so any multi-tab
  // lock error is caught right here instead of later in schema.ts or repos.
  await db.execAsync('SELECT 1;');
  return db;
}

/**
 * Opens the shared Plutilya SQLite database (cached per tab/process).
 * On Web, if another open tab holds the OPFS SyncAccessHandle lock on `plutilya.db`,
 * retries briefly (for refresh/popup races) and then falls back to an isolated
 * secondary-tab DB so the tab never crashes with `DB Error: createSyncAccessHandle`.
 */
export function openPlutilyaDb(): Promise<SQLite.SQLiteDatabase> {
  if (_dbPromise) return _dbPromise;

  hookWebUnloadRelease();

  _dbPromise = (async () => {
    try {
      const db = await openAndProbe(PRIMARY_DB_NAME);
      _resolvedDb = db;
      _isSecondaryTab = false;
      return db;
    } catch (err) {
      if (Platform.OS !== 'web' || !isOpfsLockError(err)) {
        _dbPromise = null;
        throw err;
      }

      // Brief retry in case the previous tab/refresh is still releasing OPFS
      await new Promise((r) => setTimeout(r, 280));
      try {
        const dbRetry = await openAndProbe(PRIMARY_DB_NAME);
        _resolvedDb = dbRetry;
        _isSecondaryTab = false;
        return dbRetry;
      } catch (retryErr) {
        if (!isOpfsLockError(retryErr)) {
          _dbPromise = null;
          throw retryErr;
        }
        // Genuine concurrent tab: open an isolated tab DB so UI & Cloud Sync still work
        const tabDbName = `plutilya_tab_${Date.now().toString(36)}.db`;
        const fallbackDb = await openAndProbe(tabDbName);
        _resolvedDb = fallbackDb;
        _isSecondaryTab = true;
        return fallbackDb;
      }
    }
  })();

  return _dbPromise;
}
