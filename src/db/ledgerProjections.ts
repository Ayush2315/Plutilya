// Keep the existing receipt columns readable by older clients. The projections
// use integer paise so every adjustment to a displayed total is exact.
const spendForExpense = (expenseId: string) => `
  INSERT INTO ledger_spending (expense_id, timestamp, category, share_paise)
    SELECT expense_id, timestamp, category, share_paise FROM ledger_spending_source
    WHERE expense_id = ${expenseId} AND share_paise IS NOT NULL
    ON CONFLICT(expense_id) DO UPDATE SET timestamp = excluded.timestamp,
      category = excluded.category, share_paise = excluded.share_paise
    WHERE ledger_spending.timestamp IS NOT excluded.timestamp OR ledger_spending.category IS NOT excluded.category
       OR ledger_spending.share_paise IS NOT excluded.share_paise;
  DELETE FROM ledger_spending WHERE expense_id = ${expenseId}
    AND NOT EXISTS (SELECT 1 FROM ledger_spending_source WHERE expense_id = ${expenseId} AND share_paise IS NOT NULL);`;

const incomingExpense = (item: string) => `(SELECT e.id FROM expense_items i JOIN expenses e ON e.id = i.expense_id
  WHERE i.id = ${item} AND e.remote_creator_id IS NOT NULL)`;

const addDailySpend = `
  INSERT INTO ledger_day_spending (day, total_paise, receipts)
    VALUES (substr(NEW.timestamp, 1, 10), NEW.share_paise, 1)
    ON CONFLICT(day) DO UPDATE SET total_paise = total_paise + excluded.total_paise, receipts = receipts + 1;`;

const removeDailySpend = `
  UPDATE ledger_day_spending SET total_paise = total_paise - OLD.share_paise, receipts = receipts - 1
    WHERE day = substr(OLD.timestamp, 1, 10);
  DELETE FROM ledger_day_spending WHERE day = substr(OLD.timestamp, 1, 10) AND receipts = 0;`;

const changeBalance = (row: 'NEW' | 'OLD', sign: 1 | -1) => `
  INSERT INTO ledger_outstanding (friend_id, owed_paise, owe_paise)
    SELECT ${row}.friend_id,
      CASE WHEN ${row}.direction = 'owed_to_me' THEN ${sign} * ${row}.share_paise ELSE 0 END,
      CASE WHEN ${row}.direction = 'i_owe' THEN ${sign} * ${row}.share_paise ELSE 0 END
    WHERE ${row}.is_settled = 0 AND ${row}.approval_status = 'accepted' AND ${row}.share_paise <> 0
    ON CONFLICT(friend_id) DO UPDATE SET owed_paise = owed_paise + excluded.owed_paise,
      owe_paise = owe_paise + excluded.owe_paise;
  DELETE FROM ledger_outstanding WHERE friend_id = ${row}.friend_id AND owed_paise = 0 AND owe_paise = 0;`;

export const LEDGER_PROJECTIONS_SQL = `
  CREATE TABLE IF NOT EXISTS ledger_spending (
    expense_id INTEGER PRIMARY KEY REFERENCES expenses(id) ON DELETE CASCADE,
    timestamp TEXT NOT NULL, category TEXT NOT NULL, share_paise INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ledger_spending_page ON ledger_spending(timestamp DESC, expense_id DESC);
  CREATE INDEX IF NOT EXISTS idx_ledger_spending_category_page ON ledger_spending(category, timestamp DESC, expense_id DESC);
  CREATE INDEX IF NOT EXISTS idx_friends_cloud_id ON friends(cloud_user_id) WHERE cloud_user_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_groups_sync_id ON groups(sync_id) WHERE sync_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS ledger_day_spending (
    day TEXT PRIMARY KEY, total_paise INTEGER NOT NULL, receipts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ledger_outstanding (
    friend_id INTEGER PRIMARY KEY, owed_paise INTEGER NOT NULL, owe_paise INTEGER NOT NULL
  );
  CREATE VIEW IF NOT EXISTS ledger_spending_source AS
    SELECT e.id AS expense_id, e.timestamp, e.category,
      CASE WHEN e.remote_creator_id IS NULL THEN coalesce(e.personal_share_paise, e.amount_paise)
      ELSE coalesce(e.personal_share_paise, (SELECT sum(s.share_paise) FROM expense_items i JOIN item_splits s ON s.expense_item_id = i.id
        WHERE i.expense_id = e.id AND s.approval_status = 'accepted' AND s.direction = 'i_owe'))
      END AS share_paise
    FROM expenses e;

  CREATE TRIGGER IF NOT EXISTS ledger_day_add AFTER INSERT ON ledger_spending BEGIN ${addDailySpend} END;
  CREATE TRIGGER IF NOT EXISTS ledger_day_remove AFTER DELETE ON ledger_spending BEGIN ${removeDailySpend} END;
  CREATE TRIGGER IF NOT EXISTS ledger_day_update AFTER UPDATE ON ledger_spending
    WHEN OLD.share_paise IS NOT NEW.share_paise OR substr(OLD.timestamp, 1, 10) IS NOT substr(NEW.timestamp, 1, 10)
    BEGIN ${removeDailySpend} ${addDailySpend} END;

  CREATE TRIGGER IF NOT EXISTS ledger_spending_new_expense AFTER INSERT ON expenses
    BEGIN ${spendForExpense('NEW.id')} END;
  CREATE TRIGGER IF NOT EXISTS ledger_spending_update_expense AFTER UPDATE OF amount, personal_share, timestamp, category, remote_creator_id ON expenses
    WHEN OLD.amount IS NOT NEW.amount OR OLD.personal_share IS NOT NEW.personal_share OR OLD.timestamp IS NOT NEW.timestamp
      OR OLD.category IS NOT NEW.category OR OLD.remote_creator_id IS NOT NEW.remote_creator_id
    BEGIN ${spendForExpense('NEW.id')} END;
  CREATE TRIGGER IF NOT EXISTS ledger_spending_delete_item AFTER DELETE ON expense_items
    WHEN EXISTS (SELECT 1 FROM expenses WHERE id = OLD.expense_id AND remote_creator_id IS NOT NULL)
    BEGIN ${spendForExpense('OLD.expense_id')} END;

  CREATE TRIGGER IF NOT EXISTS ledger_share_added AFTER INSERT ON item_splits BEGIN
    ${changeBalance('NEW', 1)} ${spendForExpense(incomingExpense('NEW.expense_item_id'))}
  END;
  CREATE TRIGGER IF NOT EXISTS ledger_share_removed AFTER DELETE ON item_splits BEGIN
    ${changeBalance('OLD', -1)} ${spendForExpense(incomingExpense('OLD.expense_item_id'))}
  END;
  CREATE TRIGGER IF NOT EXISTS ledger_share_updated AFTER UPDATE OF friend_id, expense_item_id, share_amount, direction, approval_status, is_settled ON item_splits
    WHEN OLD.friend_id IS NOT NEW.friend_id OR OLD.expense_item_id IS NOT NEW.expense_item_id OR OLD.share_amount IS NOT NEW.share_amount
      OR OLD.direction IS NOT NEW.direction OR OLD.approval_status IS NOT NEW.approval_status OR OLD.is_settled IS NOT NEW.is_settled
    BEGIN ${changeBalance('OLD', -1)} ${changeBalance('NEW', 1)}
      ${spendForExpense(incomingExpense('OLD.expense_item_id'))} ${spendForExpense(incomingExpense('NEW.expense_item_id'))}
    END;
`;

export const REBUILD_LEDGER_PROJECTIONS_SQL = `
  DELETE FROM ledger_spending;
  DELETE FROM ledger_day_spending;
  INSERT INTO ledger_spending (expense_id, timestamp, category, share_paise)
    SELECT expense_id, timestamp, category, share_paise FROM ledger_spending_source WHERE share_paise IS NOT NULL;
  DELETE FROM ledger_outstanding;
  INSERT INTO ledger_outstanding (friend_id, owed_paise, owe_paise)
    SELECT friend_id,
      sum(CASE WHEN direction = 'owed_to_me' THEN share_paise ELSE 0 END),
      sum(CASE WHEN direction = 'i_owe' THEN share_paise ELSE 0 END)
    FROM item_splits WHERE approval_status = 'accepted' AND is_settled = 0 AND share_paise <> 0 GROUP BY friend_id;
`;

export const OPEN_BALANCE_SHARES_SQL = `
  CREATE INDEX IF NOT EXISTS idx_open_balance_shares ON item_splits(friend_id, expense_item_id)
    WHERE is_settled = 0 AND approval_status IN ('accepted', 'pending') AND share_paise > 0;

  CREATE VIEW IF NOT EXISTS ledger_open_balance_shares AS
    SELECT s.friend_id, coalesce(s.direction, 'owed_to_me') AS direction,
      s.share_paise, s.approval_status, s.settlement_status,
      e.id AS expense_id, e.merchant, e.timestamp, coalesce(e.is_immutable, 0) AS is_immutable
    FROM item_splits s
    JOIN expense_items i ON i.id = s.expense_item_id
    JOIN expenses e ON e.id = i.expense_id
    WHERE s.is_settled = 0 AND s.approval_status IN ('accepted', 'pending') AND s.share_paise > 0;
`;

export const READ_OPEN_BALANCES_SQL = `
  WITH by_friend AS (
    SELECT friend_id,
      sum(CASE WHEN approval_status = 'accepted' AND is_immutable = 0
        THEN CASE WHEN direction = 'owed_to_me' THEN share_paise ELSE -share_paise END ELSE 0 END) AS net_paise,
      sum(CASE WHEN approval_status = 'accepted' AND is_immutable = 1 AND direction = 'i_owe' THEN share_paise ELSE 0 END) AS separate_owe,
      sum(CASE WHEN approval_status = 'accepted' AND is_immutable = 1 AND direction = 'owed_to_me' THEN share_paise ELSE 0 END) AS separate_owed,
      sum(CASE WHEN approval_status = 'pending' AND direction = 'i_owe' THEN share_paise ELSE 0 END) AS pending_owe_paise,
      sum(CASE WHEN approval_status = 'pending' AND direction = 'owed_to_me' THEN share_paise ELSE 0 END) AS pending_owed_paise
    FROM ledger_open_balance_shares GROUP BY friend_id
  )
  SELECT f.id AS friend_id, f.name AS friend_name,
    max(-b.net_paise, 0) + b.separate_owe AS owe_paise,
    max(b.net_paise, 0) + b.separate_owed AS owed_paise,
    b.pending_owe_paise, b.pending_owed_paise
  FROM by_friend b JOIN friends f ON f.id = b.friend_id
  ORDER BY f.name COLLATE NOCASE, f.id
`;

export const READ_OPEN_BALANCE_BILLS_SQL = `
  SELECT expense_id, merchant, direction, approval_status, settlement_status, sum(share_paise) AS share_paise
  FROM ledger_open_balance_shares WHERE friend_id = ?
  GROUP BY expense_id, direction, approval_status, settlement_status
  ORDER BY timestamp DESC, expense_id DESC, direction, approval_status, settlement_status
`;

// UTC days wholly inside the requested local-month range use the daily rollup.
// Each partial UTC day uses an indexed timestamp range, including offset and DST boundaries.
export const READ_SPENDING_TOTAL_SQL = `SELECT coalesce(sum(paise), 0) AS paise FROM (
  SELECT sum(total_paise) AS paise FROM ledger_day_spending WHERE day > substr(?1, 1, 10) AND day < substr(?2, 1, 10)
  UNION ALL
  SELECT sum(share_paise) FROM ledger_spending WHERE timestamp BETWEEN ?1 AND min(?2, substr(?1, 1, 10) || ' 23:59:59')
  UNION ALL
  SELECT sum(share_paise) FROM ledger_spending WHERE substr(?1, 1, 10) <> substr(?2, 1, 10)
    AND timestamp BETWEEN substr(?2, 1, 10) || ' 00:00:00' AND ?2
)`;
