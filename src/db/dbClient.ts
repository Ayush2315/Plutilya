import { Platform } from 'react-native';
import * as SQLite from 'expo-sqlite';

export const IDENTITY_DB_NAME = 'plutilya.db';

type RpcMethod = 'execAsync' | 'runAsync' | 'getAllAsync' | 'getFirstAsync';

interface RpcRequest {
  kind: 'rpc_req';
  reqId: string;
  method: RpcMethod;
  sql: string;
  args: unknown[];
}

interface RpcResponse {
  kind: 'rpc_res';
  reqId: string;
  ok: boolean;
  data?: unknown;
  error?: string;
}

type ChannelMsg =
  | RpcRequest
  | RpcResponse
  | { kind: 'ping'; reqId: string }
  | { kind: 'pong'; reqId: string }
  | { kind: 'primary_released' };

function createConnection(name: string) {
  const channelName = name === IDENTITY_DB_NAME ? 'plutilya_db_rpc_v1' : `plutilya_db_rpc_v2_${name}`;
  let _dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
  let _resolvedDb: SQLite.SQLiteDatabase | null = null;
  let _isSecondaryTab = false;
  let _unloadHooked = false;
  let _hostChannel: BroadcastChannel | null = null;

  function isSecondaryTabDb(): boolean {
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
    const release = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      if (_resolvedDb && !_isSecondaryTab) {
        // The document owns the worker and its OPFS lock. Closing here can
        // finalize statements while outstanding reads are still using them.
        _hostChannel?.postMessage({ kind: 'primary_released' } satisfies ChannelMsg);
      }
      try {
        _hostChannel?.close();
      } catch {
        // ignore
      }
      _hostChannel = null;
    };
    window.addEventListener('pagehide', release);
  }

  function startPrimaryRpcHost(db: SQLite.SQLiteDatabase): void {
    if (Platform.OS !== 'web' || typeof BroadcastChannel === 'undefined') return;
    if (_hostChannel) return;

    const ch = new BroadcastChannel(channelName);
    _hostChannel = ch;

    ch.onmessage = async (event: MessageEvent<ChannelMsg>) => {
      const msg = event.data;
      if (!msg) return;

      if (msg.kind === 'ping') {
        ch.postMessage({ kind: 'pong', reqId: msg.reqId } satisfies ChannelMsg);
        return;
      }

      if (msg.kind === 'rpc_req') {
        try {
          const activeDb = _resolvedDb ?? db;
          let data: unknown;
          if (msg.method === 'execAsync') {
            await activeDb.execAsync(msg.sql);
            data = null;
          } else if (msg.method === 'runAsync') {
            const res = await (activeDb.runAsync as (...a: unknown[]) => Promise<{ lastInsertRowId: number; changes: number }>)(
              msg.sql,
              ...msg.args,
            );
            data = {
              lastInsertRowId: Number(res?.lastInsertRowId ?? 0),
              changes: Number(res?.changes ?? 0),
            };
          } else if (msg.method === 'getAllAsync') {
            data = await (activeDb.getAllAsync as (...a: unknown[]) => Promise<unknown[]>)(
              msg.sql,
              ...msg.args,
            );
          } else if (msg.method === 'getFirstAsync') {
            data = await (activeDb.getFirstAsync as (...a: unknown[]) => Promise<unknown>)(
              msg.sql,
              ...msg.args,
            );
          }
          if (_hostChannel !== ch) return;
          ch.postMessage({
            kind: 'rpc_res',
            reqId: msg.reqId,
            ok: true,
            data,
          } satisfies ChannelMsg);
        } catch (err) {
          if (_hostChannel !== ch) return;
          ch.postMessage({
            kind: 'rpc_res',
            reqId: msg.reqId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          } satisfies ChannelMsg);
        }
      }
    };
  }

  function createSecondaryTabProxy(): SQLite.SQLiteDatabase {
    const ch = new BroadcastChannel(channelName);
    const pending = new Map<
      string,
      { resolve: (val: unknown) => void; reject: (err: Error) => void }
    >();
    let promotedDb: SQLite.SQLiteDatabase | null = null;
    let promoting: Promise<SQLite.SQLiteDatabase> | null = null;

    const tryPromoteToPrimary = async (): Promise<SQLite.SQLiteDatabase> => {
      if (promotedDb) return promotedDb;
      if (!promoting) {
        promoting = (async () => {
          const delays = [150, 300, 500, 800];
          let lastErr: unknown = null;
          for (const delay of delays) {
            await new Promise((r) => setTimeout(r, delay));
            try {
              const realDb = await openAndProbe(name);
              promotedDb = realDb;
              _resolvedDb = realDb;
              _isSecondaryTab = false;
              startPrimaryRpcHost(realDb);
              return realDb;
            } catch (err) {
              lastErr = err;
              if (!isOpfsLockError(err)) throw err;
            }
          }
          throw lastErr instanceof Error ? lastErr : new Error('Failed to promote secondary tab DB');
        })().catch((err) => {
          promoting = null;
          throw err;
        });
      }
      return promoting;
    };

    ch.onmessage = (event: MessageEvent<ChannelMsg>) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.kind === 'primary_released') {
        void tryPromoteToPrimary().catch(() => {});
        return;
      }
      if (msg.kind === 'rpc_res') {
        const entry = pending.get(msg.reqId);
        if (!entry) return;
        pending.delete(msg.reqId);
        if (msg.ok) entry.resolve(msg.data);
        else entry.reject(new Error(msg.error || 'Remote SQLite RPC failed.'));
      }
    };

    const callRpc = async (method: RpcMethod, sql: string, args: unknown[]): Promise<unknown> => {
      if (promotedDb) {
        return (promotedDb[method] as (...a: unknown[]) => Promise<unknown>)(sql, ...args);
      }
      const reqId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
      try {
        return await new Promise<unknown>((resolve, reject) => {
          const timeout = setTimeout(() => {
            pending.delete(reqId);
            reject(new Error('RPC_TIMEOUT'));
          }, 1800);

          pending.set(reqId, {
            resolve: (val) => {
              clearTimeout(timeout);
              resolve(val);
            },
            reject: (err) => {
              clearTimeout(timeout);
              reject(err);
            },
          });

          ch.postMessage({
            kind: 'rpc_req',
            reqId,
            method,
            sql,
            args,
          } satisfies ChannelMsg);
        });
      } catch (err) {
        if (err instanceof Error && err.message === 'RPC_TIMEOUT') {
          const realDb = await tryPromoteToPrimary();
          return (realDb[method] as (...a: unknown[]) => Promise<unknown>)(sql, ...args);
        }
        throw err;
      }
    };

    return {
      execAsync: async (sql: string) => {
        await callRpc('execAsync', sql, []);
      },
      runAsync: async (sql: string, ...args: unknown[]) => {
        return (await callRpc('runAsync', sql, args)) as SQLite.SQLiteRunResult;
      },
      getAllAsync: async <T = unknown>(sql: string, ...args: unknown[]) => {
        return (await callRpc('getAllAsync', sql, args)) as T[];
      },
      getFirstAsync: async <T = unknown>(sql: string, ...args: unknown[]) => {
        return (await callRpc('getFirstAsync', sql, args)) as T | null;
      },
      closeAsync: async () => {
        try {
          ch.close();
        } catch {
          // ignore
        }
      },
    } as unknown as SQLite.SQLiteDatabase;
  }

  async function pingPrimaryHost(timeoutMs = 300): Promise<boolean> {
    if (typeof BroadcastChannel === 'undefined') return false;
    return new Promise<boolean>((resolve) => {
      const ch = new BroadcastChannel(channelName);
      const reqId = `ping_${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => {
        try {
          ch.close();
        } catch {
          // ignore
        }
        resolve(false);
      }, timeoutMs);

      ch.onmessage = (event: MessageEvent<ChannelMsg>) => {
        if (event.data?.kind === 'pong' && event.data.reqId === reqId) {
          clearTimeout(timer);
          try {
            ch.close();
          } catch {
            // ignore
          }
          resolve(true);
        }
      };
      ch.postMessage({ kind: 'ping', reqId } satisfies ChannelMsg);
    });
  }

  async function openAndProbe(dbName: string): Promise<SQLite.SQLiteDatabase> {
    const db = await SQLite.openDatabaseAsync(dbName);
    // Trigger OPFS SyncAccessHandle acquisition immediately so multi-tab locks surface here.
    await db.execAsync('PRAGMA foreign_keys = ON; SELECT 1;');
    return db;
  }

  /**
   * Opens the shared Plutilya SQLite database.
   * - Tab 1 acquires `plutilya.db` directly via OPFS and hosts a BroadcastChannel RPC bridge.
   * - Any concurrent / duplicate Tab 2+ detects the OPFS lock and connects seamlessly to
   *   Tab 1's live `plutilya.db` via BroadcastChannel RPC (auto-promoting to primary if Tab 1 closes).
   */
  function open(): Promise<SQLite.SQLiteDatabase> {
    if (_dbPromise) return _dbPromise;

    hookWebUnloadRelease();

    _dbPromise = (async () => {
      try {
        const db = await openAndProbe(name);
        _resolvedDb = db;
        _isSecondaryTab = false;
        startPrimaryRpcHost(db);
        return db;
      } catch (err) {
        if (Platform.OS !== 'web' || !isOpfsLockError(err)) {
          _dbPromise = null;
          throw err;
        }

        // Check if an active Primary Tab is hosting the RPC bridge
        const hasPrimary = await pingPrimaryHost(300);
        if (hasPrimary) {
          const proxy = createSecondaryTabProxy();
          _resolvedDb = proxy;
          _isSecondaryTab = true;
          return proxy;
        }

        // Previous tab might be mid-refresh releasing OPFS; retry opening primary directly
        await new Promise((r) => setTimeout(r, 400));
        try {
          const dbRetry = await openAndProbe(name);
          _resolvedDb = dbRetry;
          _isSecondaryTab = false;
          startPrimaryRpcHost(dbRetry);
          return dbRetry;
        } catch (retryErr) {
          if (!isOpfsLockError(retryErr)) {
            _dbPromise = null;
            throw retryErr;
          }
          // Final check in case a sibling tab won the race
          const hasPrimaryNow = await pingPrimaryHost(500);
          if (hasPrimaryNow) {
            const proxy = createSecondaryTabProxy();
            _resolvedDb = proxy;
            _isSecondaryTab = true;
            return proxy;
          }
          _dbPromise = null;
          throw retryErr;
        }
      }
    })();

    return _dbPromise;
  }

  return { open, isSecondaryTabDb };
}

const connections = new Map<string, ReturnType<typeof createConnection>>();
let activeLedgerName: string | null = null;

export function ledgerName(userId: number | null): string {
  return userId == null ? 'plutilya-guest.db' : `plutilya-account-${userId}.db`;
}

export function selectLedger(name: string | null): void {
  activeLedgerName = name;
}

export function isLedgerSelected(name: string): boolean {
  return activeLedgerName === name;
}

export function openNamedDatabase(name: string): Promise<SQLite.SQLiteDatabase> {
  let connection = connections.get(name);
  if (!connection) {
    connection = createConnection(name);
    connections.set(name, connection);
  }
  return connection.open();
}

export function openIdentityDb(): Promise<SQLite.SQLiteDatabase> {
  return openNamedDatabase(IDENTITY_DB_NAME);
}

export function openPlutilyaDb(): Promise<SQLite.SQLiteDatabase> {
  if (!activeLedgerName) return Promise.reject(new Error('Open an account or the guest ledger first.'));
  return openNamedDatabase(activeLedgerName);
}

export function isSecondaryTabDb(): boolean {
  return (activeLedgerName && connections.get(activeLedgerName)?.isSecondaryTabDb()) === true;
}

const _ledgerListeners = new Set<() => void>();

/** Subscribe to local expense/split mutations for background cloud sync. */
export function onLedgerChanged(cb: () => void): () => void {
  _ledgerListeners.add(cb);
  return () => {
    _ledgerListeners.delete(cb);
  };
}

/** Notify subscribers (debounced cloud auto-sync) after a local mutation. */
export function notifyLedgerChanged(): void {
  for (const cb of _ledgerListeners) {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  }
}
