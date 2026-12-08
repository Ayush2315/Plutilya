const projectItemPayment = `
  INSERT INTO item_splits (expense_item_id, friend_id, share_quantity, share_amount, direction,
    approval_status, settlement_status, is_settled, claimed_paid_at, settled_at, created_at, item_payment_id)
  SELECT NEW.expense_item_id, NEW.counterparty_id, NEW.share_quantity, NEW.share_amount,
    CASE WHEN NEW.your_role = 'debtor' THEN 'i_owe' ELSE 'owed_to_me' END,
    NEW.approval_status, NEW.settlement_status, NEW.settlement_status = 'paid',
    NEW.claimed_paid_at, NEW.settled_at, NEW.created_at, NEW.id
  WHERE NEW.your_role IN ('payer', 'debtor') AND NEW.counterparty_id IS NOT NULL
  ON CONFLICT(item_payment_id) DO UPDATE SET friend_id = excluded.friend_id,
    share_quantity = excluded.share_quantity, share_amount = excluded.share_amount,
    direction = excluded.direction, approval_status = excluded.approval_status,
    settlement_status = excluded.settlement_status, is_settled = excluded.is_settled,
    claimed_paid_at = excluded.claimed_paid_at, settled_at = excluded.settled_at;
  DELETE FROM item_splits WHERE item_payment_id = NEW.id
    AND (NEW.your_role NOT IN ('payer','debtor') OR NEW.counterparty_id IS NULL);
  UPDATE expenses SET personal_share = (
    SELECT sum(round(p.share_amount * 100)) / 100.0 FROM expense_item_payments p
    JOIN expense_items i ON i.id = p.expense_item_id
    WHERE i.expense_id = expenses.id AND p.your_role IN ('debtor', 'self') AND p.approval_status = 'accepted'
  )
  WHERE id = (SELECT expense_id FROM expense_items WHERE id = NEW.expense_item_id) AND remote_creator_id IS NOT NULL;
`;

export const ITEM_PAYMENTS_SQL = `
  CREATE TABLE IF NOT EXISTS expense_item_payments (
    id INTEGER PRIMARY KEY,
    expense_item_id INTEGER NOT NULL REFERENCES expense_items(id) ON DELETE CASCADE,
    payer_friend_id INTEGER,
    debtor_friend_id INTEGER,
    payer_cloud_id TEXT,
    debtor_cloud_id TEXT,
    counterparty_id INTEGER REFERENCES friends(id) ON DELETE SET NULL,
    payer_label TEXT NOT NULL,
    debtor_label TEXT NOT NULL,
    share_quantity REAL NOT NULL CHECK (share_quantity > 0),
    share_amount REAL NOT NULL CHECK (share_amount > 0),
    your_role TEXT NOT NULL CHECK (your_role IN ('payer','debtor','self','observer')),
    self_paid INTEGER NOT NULL DEFAULT 0,
    approval_status TEXT NOT NULL CHECK (approval_status IN ('pending','accepted','declined')),
    needs_response INTEGER NOT NULL DEFAULT 0,
    settlement_status TEXT NOT NULL CHECK (settlement_status IN ('unpaid','pending_confirmation','paid')),
    can_confirm INTEGER NOT NULL DEFAULT 0,
    offline_debtor INTEGER NOT NULL DEFAULT 0,
    claimed_paid_at TEXT,
    settled_at TEXT,
    payer_online INTEGER NOT NULL DEFAULT 0,
    query_text TEXT,
    query_reply TEXT,
    cloud_id TEXT UNIQUE,
    cloud_updated_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_item_payments_item ON expense_item_payments(expense_item_id);
  CREATE TABLE IF NOT EXISTS receipt_offline_contacts (
    creator_id TEXT NOT NULL, contact_ref TEXT NOT NULL,
    friend_id INTEGER NOT NULL REFERENCES friends(id) ON DELETE CASCADE,
    PRIMARY KEY (creator_id, contact_ref)
  );
  CREATE INDEX IF NOT EXISTS idx_item_payments_pending ON expense_item_payments(settlement_status, can_confirm)
    WHERE settlement_status = 'pending_confirmation';
  CREATE UNIQUE INDEX IF NOT EXISTS idx_item_payment_projection ON item_splits(item_payment_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_expense_item_position ON expense_items(expense_id, line_index)
    WHERE line_index IS NOT NULL;

  CREATE TRIGGER IF NOT EXISTS project_item_payment_insert AFTER INSERT ON expense_item_payments
  BEGIN ${projectItemPayment} END;

  CREATE TRIGGER IF NOT EXISTS project_item_payment_update AFTER UPDATE OF
    counterparty_id, your_role, approval_status, settlement_status, claimed_paid_at, settled_at, share_amount, share_quantity
    ON expense_item_payments WHEN NEW.counterparty_id IS NOT OLD.counterparty_id OR NEW.your_role <> OLD.your_role
      OR NEW.approval_status <> OLD.approval_status OR NEW.settlement_status <> OLD.settlement_status
      OR NEW.claimed_paid_at IS NOT OLD.claimed_paid_at OR NEW.settled_at IS NOT OLD.settled_at OR NEW.share_amount <> OLD.share_amount
      OR NEW.share_quantity <> OLD.share_quantity
  BEGIN ${projectItemPayment} END;

  CREATE TRIGGER IF NOT EXISTS project_item_payment_delete AFTER DELETE ON expense_item_payments
  BEGIN
    DELETE FROM item_splits WHERE item_payment_id = OLD.id;
  END;
`;
