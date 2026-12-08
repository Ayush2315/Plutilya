import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { LEDGER_OPERATION_SQL } from '../src/db/ledgerSql.ts';
import { ITEM_PAYMENTS_SQL } from '../src/db/itemPaymentsSql.ts';
import { OPEN_BALANCE_SHARES_SQL, READ_OPEN_BALANCE_BILLS_SQL, READ_OPEN_BALANCES_SQL } from '../src/db/ledgerProjections.ts';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE expenses (id INTEGER PRIMARY KEY, amount REAL NOT NULL, merchant TEXT NOT NULL,
      category TEXT NOT NULL, app_name TEXT, source TEXT NOT NULL, timestamp TEXT NOT NULL,
      notes TEXT, paid_by_friend_id INTEGER, payment_state TEXT NOT NULL, created_by_user_id INTEGER,
      is_immutable INTEGER NOT NULL, sync_id TEXT, synced_at TEXT, receipt_synced INTEGER NOT NULL,
      remote_creator_id TEXT, personal_share REAL);
    CREATE TABLE expense_items (id INTEGER PRIMARY KEY, expense_id INTEGER REFERENCES expenses(id) ON DELETE CASCADE,
      item_name TEXT NOT NULL, unit_price REAL NOT NULL, quantity REAL NOT NULL, is_summary INTEGER NOT NULL DEFAULT 0, line_index INTEGER, payer_label TEXT);
    CREATE TABLE friends (id INTEGER PRIMARY KEY, connection_status TEXT, cloud_user_id TEXT, name TEXT);
    CREATE TABLE item_splits (id INTEGER PRIMARY KEY, expense_item_id INTEGER REFERENCES expense_items(id) ON DELETE CASCADE,
      friend_id INTEGER REFERENCES friends(id), share_quantity REAL, share_amount REAL,
      share_paise INTEGER AS (CAST(round(share_amount * 100) AS INTEGER)),
      direction TEXT, created_at TEXT, approval_status TEXT, remote_split_id TEXT, item_payment_id INTEGER,
      settlement_status TEXT, is_settled INTEGER, claimed_paid_at TEXT, settled_at TEXT);
    INSERT INTO friends VALUES (1, 'accepted', 'cloud-friend', 'Ava'), (2, 'accepted', NULL, 'Bo');
    ${ITEM_PAYMENTS_SQL}
    ${LEDGER_OPERATION_SQL}
    ${OPEN_BALANCE_SHARES_SQL}`);
  return db;
}

const receipt = {
  sync_id: 'plu_test', amount: 12, merchant: 'Cafe', category: 'food', source: 'manual',
  payment_state: 'paid', timestamp: '2026-12-06 01:00:00', is_immutable: 0, created_by_user_id: 1,
  items: [
    { item_name: 'Tea', quantity: 2, unit_price: 4 },
    { item_name: 'Toast', quantity: 1, unit_price: 4 },
  ],
};

function command(db, kind, body) {
  db.prepare('INSERT INTO ledger_operations VALUES (?, ?)').run(kind, JSON.stringify(body));
}

test('item payments preserve separate payers and project only the signed-in person’s balances', () => {
  const db = database();
  const line = (item_index, payer_friend_id, debtor_friend_id, share_amount) => ({
    item_index, payer_friend_id, debtor_friend_id, share_amount, share_quantity: 1,
    payer_label: 'You', debtor_label: 'You',
  });
  const body = {
    ...receipt, personal_share: 5, item_payments: [
      line(0, null, 2, 3), line(0, null, null, 5), line(1, 2, 1, 3), line(1, 2, 2, 1),
    ],
  };
  command(db, 'receipt', body);
  command(db, 'receipt', body);
  const rows = db.prepare('SELECT your_role, share_amount FROM expense_item_payments ORDER BY id').all();
  assert.deepEqual(rows.map((row) => [row.your_role, row.share_amount]), [['payer', 3], ['self', 5], ['observer', 3], ['observer', 1]]);
  assert.equal(db.prepare('SELECT sum(share_amount) AS amount FROM item_splits').get().amount, 3);
  db.exec("UPDATE expense_item_payments SET settlement_status = 'paid' WHERE your_role = 'payer'");
  assert.equal(db.prepare('SELECT is_settled FROM item_splits').get().is_settled, 1);
  assert.equal(db.prepare('SELECT personal_share FROM expenses').get().personal_share, 5);
  db.close();
});

test('open balances net each contact’s approved items across payers and keep proposed or separate amounts visible', () => {
  const db = database();
  const share = (item_index, payer_friend_id, debtor_friend_id, share_amount) => ({
    item_index, payer_friend_id, debtor_friend_id, share_amount, share_quantity: 1,
    payer_label: 'Payer', debtor_label: 'Participant',
  });
  command(db, 'receipt', {
    ...receipt, amount: 250, personal_share: 130,
    items: [{ item_name: 'Ketchup', unit_price: 80, quantity: 1 }, { item_name: 'Tea', unit_price: 100, quantity: 1 },
      { item_name: 'Pizza', unit_price: 70, quantity: 1 }],
    item_payments: [share(0, null, 1, 35), share(0, null, null, 45), share(1, 2, null, 65),
      share(1, 2, 1, 20), share(1, 2, 2, 15), share(2, 1, null, 20), share(2, 1, 1, 50)],
  });
  const balances = () => db.prepare(READ_OPEN_BALANCES_SQL).all().map((row) => [
    row.friend_name, row.owe_paise, row.owed_paise, row.pending_owe_paise, row.pending_owed_paise,
  ]);
  assert.deepEqual(balances(), [['Ava', 0, 0, 2000, 3500], ['Bo', 6500, 0, 0, 0]]);

  db.exec("UPDATE expense_item_payments SET approval_status = 'accepted' WHERE counterparty_id = 1");
  assert.deepEqual(balances(), [['Ava', 0, 1500, 0, 0], ['Bo', 6500, 0, 0, 0]]);
  const bills = db.prepare(READ_OPEN_BALANCE_BILLS_SQL).all(1);
  assert.deepEqual(bills.map((bill) => [bill.direction, bill.share_paise]), [['i_owe', 2000], ['owed_to_me', 3500]]);

  command(db, 'receipt', {
    ...receipt, merchant: 'Separate loan', sync_id: 'separate_loan', is_immutable: 1,
    item_payments: [share(0, null, 2, 8)],
  });
  assert.deepEqual(balances(), [['Ava', 0, 1500, 0, 0], ['Bo', 6500, 800, 0, 0]]);
  db.exec("UPDATE expense_item_payments SET settlement_status = 'pending_confirmation' WHERE counterparty_id = 2 AND your_role = 'debtor'");
  assert.equal(db.prepare(READ_OPEN_BALANCE_BILLS_SQL).all(2).find((bill) => bill.direction === 'i_owe').settlement_status, 'pending_confirmation');
  db.exec("UPDATE expense_item_payments SET settlement_status = 'paid' WHERE counterparty_id = 2 AND your_role = 'debtor'");
  db.exec("UPDATE expense_item_payments SET approval_status = 'declined' WHERE counterparty_id = 1 AND your_role = 'debtor'");
  assert.deepEqual(balances(), [['Ava', 0, 3500, 0, 0], ['Bo', 0, 800, 0, 0]]);
  db.exec("DELETE FROM expenses WHERE sync_id = 'plu_test'");
  assert.deepEqual(balances(), [['Bo', 0, 800, 0, 0]]);
  db.close();
});

test('unknown item payers fail atomically', () => {
  const db = database();
  assert.throws(() => command(db, 'receipt', {
    ...receipt, item_payments: [{ item_index: 0, payer_friend_id: 999, payer_label: 'Unknown', debtor_label: 'You', share_quantity: 1, share_amount: 6 }],
  }), /no longer available/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM expenses').get().n, 0);
  db.close();
});

test('an already saved receipt can add item payers without changing the receipt positions', () => {
  const db = database();
  command(db, 'receipt', receipt);
  const { id } = db.prepare('SELECT id FROM expenses').get();
  db.exec('UPDATE expense_items SET line_index = NULL');
  command(db, 'splits', {
    expenseId: id, personalShare: 6, splits: [], item_payments: [
      { item_index: 0, payer_friend_id: 2, debtor_friend_id: null, payer_label: 'Bo', debtor_label: 'You', share_quantity: 1, share_amount: 6 },
      { item_index: 1, payer_friend_id: null, debtor_friend_id: 2, payer_label: 'You', debtor_label: 'Bo', share_quantity: 1, share_amount: 4 },
    ],
  });
  const saved = db.prepare('SELECT line_index, payer_label FROM expense_items ORDER BY id').all();
  assert.deepEqual(saved.map((row) => Object.values(row)), [[0, 'Bo'], [1, 'You']]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM item_splits').get().n, 2);
  db.close();
});

test('a receipt revision is atomic, checks ownership and preserves settled items', () => {
  const db = database();
  command(db, 'receipt', receipt);
  const { id } = db.prepare('SELECT id FROM expenses').get();
  const expected = { amount: 12, merchant: 'Cafe', category: 'food', is_immutable: false, payment_state: 'paid', app_name: null, notes: null };
  const replacement = { ...receipt, sync_id: 'plu_edit', amount: 16, replacement: { id, expected } };
  assert.throws(() => command(db, 'receipt', { ...replacement, created_by_user_id: 2 }), /changed/);
  assert.throws(() => command(db, 'receipt', { ...replacement, split_lines: [{ item_index: 3 }] }), /no longer available/);
  assert.equal(db.prepare('SELECT amount FROM expenses').get().amount, 12);
  command(db, 'receipt', replacement);
  command(db, 'receipt', replacement);
  const expenses = db.prepare('SELECT sync_id, amount FROM expenses').all();
  assert.deepEqual(expenses.map((e) => [e.sync_id, e.amount]), [['plu_edit', 16]]);
  const edited = db.prepare('SELECT id FROM expenses').get().id;
  command(db, 'splits', {
    expenseId: edited, splits: [],
    item_payments: [{ item_index: 0, debtor_friend_id: 2, payer_label: 'You', debtor_label: 'Bo', share_amount: 5, share_quantity: 1 }],
  });
  db.exec("UPDATE expense_item_payments SET settlement_status = 'paid'");
  assert.throws(() => command(db, 'receipt', {
    ...replacement, sync_id: 'plu_locked', replacement: { id: edited, expected: { ...expected, amount: 16 } },
  }), /locked/);
  assert.equal(db.prepare('SELECT settlement_status FROM expense_item_payments').get().settlement_status, 'paid');
  assert.equal(db.prepare('SELECT count(*) AS total FROM expenses').get().total, 1);
  db.close();
});

test('quick split saves the receipt and shares together and excludes incomplete writes', () => {
  const db = database();
  const line = { item_index: 1, friend_id: 1, share_quantity: 1, share_amount: 6, direction: 'owed_to_me' };
  assert.throws(() => command(db, 'receipt', { ...receipt, personal_share: 6, split_lines: [{ ...line, item_index: 9 }] }), /no longer available/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM expenses').get().n, 0);
  const splitReceipt = { ...receipt, personal_share: 6, split_lines: [line] };
  command(db, 'receipt', splitReceipt);
  command(db, 'receipt', splitReceipt);
  const result = db.prepare(`SELECT i.item_name, s.share_amount, s.approval_status, e.personal_share
    FROM item_splits s JOIN expense_items i ON i.id = s.expense_item_id JOIN expenses e ON e.id = i.expense_id`).all();
  assert.deepEqual(result.map(row => ({ ...row })), [
    { item_name: 'Toast', share_amount: 6, approval_status: 'pending', personal_share: 6 },
  ]);
  db.close();
});

test('receipt and lines are atomic and retries do not duplicate or resurrect them', () => {
  const db = database();
  assert.throws(() => command(db, 'receipt', { ...receipt, items: [{ item_name: 'Tea' }] }));
  assert.equal(db.prepare('SELECT count(*) AS n FROM expenses').get().n, 0);

  command(db, 'receipt', receipt);
  command(db, 'receipt', receipt);
  assert.equal(db.prepare('SELECT count(*) AS n FROM expenses').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM expense_items').get().n, 2);
  db.exec('DELETE FROM expenses');
  command(db, 'receipt', receipt);
  assert.equal(db.prepare('SELECT count(*) AS n FROM expenses').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM expense_items').get().n, 0);
  assert.equal(db.prepare('SELECT sync_id FROM expense_deletions').get().sync_id, 'plu_test');
  db.close();
});

test('split validation leaves the previous shares intact and starts cloud shares pending', () => {
  const db = database();
  command(db, 'receipt', receipt);
  const split = { expense_item_id: 1, friend_id: 1, share_quantity: 1, share_amount: 4 };
  command(db, 'splits', { expenseId: 1, splits: [split], personalShare: 8 });
  assert.throws(() => command(db, 'splits', { expenseId: 1, splits: [{ ...split, expense_item_id: 99 }] }));
  assert.equal(db.prepare('SELECT personal_share FROM expenses').get().personal_share, 8);
  assert.equal(db.prepare('SELECT approval_status FROM item_splits').get().approval_status, 'pending');
  db.exec("UPDATE item_splits SET remote_split_id = 'posted'");
  assert.throws(() => command(db, 'splits', { expenseId: 1, splits: [] }), /published split/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM item_splits').get().n, 1);
  db.close();
});
