import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { LEDGER_PROJECTIONS_SQL, READ_SPENDING_TOTAL_SQL, REBUILD_LEDGER_PROJECTIONS_SQL } from '../src/db/ledgerProjections.ts';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE expenses (id INTEGER PRIMARY KEY, timestamp TEXT, amount REAL, personal_share REAL,
      category TEXT DEFAULT 'food', remote_creator_id TEXT,
      amount_paise INTEGER AS (CAST(round(amount * 100) AS INTEGER)),
      personal_share_paise INTEGER AS (CAST(round(personal_share * 100) AS INTEGER)));
    CREATE TABLE friends (id INTEGER PRIMARY KEY, cloud_user_id TEXT, connection_status TEXT);
    CREATE TABLE groups (id INTEGER PRIMARY KEY, sync_id TEXT);
    CREATE TABLE expense_items (id INTEGER PRIMARY KEY, expense_id INTEGER REFERENCES expenses(id) ON DELETE CASCADE);
    CREATE TABLE item_splits (id INTEGER PRIMARY KEY, expense_item_id INTEGER REFERENCES expense_items(id) ON DELETE CASCADE,
      friend_id INTEGER REFERENCES friends(id) ON DELETE CASCADE, share_amount REAL,
      share_paise INTEGER AS (CAST(round(share_amount * 100) AS INTEGER)), direction TEXT, approval_status TEXT, is_settled INTEGER);
    INSERT INTO friends VALUES (1, 'peer', 'accepted');
    INSERT INTO expenses (id, timestamp, amount, personal_share, remote_creator_id) VALUES
      (1, '2026-11-30 18:29:59', 99, NULL, NULL), (2, '2026-11-30 18:30:00', 150, 50, NULL),
      (3, '2026-12-05 12:00:00', 72.49, NULL, 'peer'), (4, '2026-12-31 18:30:00', 99, NULL, NULL);
    INSERT INTO expense_items VALUES (1, 3), (2, 2);
    INSERT INTO item_splits (id, expense_item_id, friend_id, share_amount, direction, approval_status, is_settled) VALUES
      (1, 1, 1, 24.17, 'i_owe', 'pending', 0), (2, 2, 1, 50, 'owed_to_me', 'accepted', 0);
    ${LEDGER_PROJECTIONS_SQL}
    ${REBUILD_LEDGER_PROJECTIONS_SQL}`);
  return db;
}

const month = ['2026-11-30 18:30:00', '2026-12-31 18:29:59'];
const total = (db) => db.prepare(READ_SPENDING_TOTAL_SQL.replaceAll('?1', ':start').replaceAll('?2', ':end'))
  .get({ start: month[0], end: month[1] }).paise;
const balances = (db) => db.prepare('SELECT owed_paise, owe_paise FROM ledger_outstanding WHERE friend_id = 1').get();

test('month boundaries, accepted incoming shares, settlements, and withdrawals stay in sync', () => {
  const db = database();
  assert.equal(total(db), 5000);
  assert.deepEqual({ ...balances(db) }, { owed_paise: 5000, owe_paise: 0 });
  db.exec("UPDATE item_splits SET approval_status = 'accepted' WHERE id = 1");
  assert.equal(total(db), 7417);
  assert.deepEqual({ ...balances(db) }, { owed_paise: 5000, owe_paise: 2417 });
  db.exec("UPDATE item_splits SET approval_status = 'accepted' WHERE id = 1");
  assert.equal(total(db), 7417);
  db.exec('UPDATE item_splits SET is_settled = 1 WHERE id = 1');
  assert.equal(total(db), 7417);
  assert.deepEqual({ ...balances(db) }, { owed_paise: 5000, owe_paise: 0 });
  db.exec('DELETE FROM expenses WHERE id = 3');
  assert.equal(total(db), 5000);
  db.exec('DELETE FROM expenses WHERE id = 2');
  assert.equal(total(db), 0);
  assert.equal(balances(db), undefined);
  db.close();
});

test('legacy imports and a rebuild preserve exact totals without duplicate contributions', () => {
  const db = database();
  db.exec(`INSERT OR IGNORE INTO expenses (id, timestamp, amount) VALUES (5, '2026-12-03 12:00:00', 0.10);
    INSERT OR IGNORE INTO expenses (id, timestamp, amount) VALUES (6, '2026-12-03 12:00:00', 0.20);
    UPDATE expenses SET personal_share = 0 WHERE id = 2;`);
  assert.equal(total(db), 30);
  db.exec(REBUILD_LEDGER_PROJECTIONS_SQL);
  assert.equal(total(db), 30);
  assert.deepEqual(db.prepare(`SELECT expense_id FROM ledger_spending WHERE (timestamp, expense_id) < (?, ?)
    ORDER BY timestamp DESC, expense_id DESC LIMIT 2`).all('2026-12-03 12:00:00', 6).map((row) => row.expense_id), [5, 2]);
  db.close();
});
