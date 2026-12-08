const insertItemPayments = (expenseMatch: string) => `
      SELECT RAISE(ABORT, 'Some item payers or participants are no longer available.')
      WHERE EXISTS (
        SELECT 1 FROM json_each(NEW.payload, '$.item_payments') share
        JOIN expenses e ON ${expenseMatch}
        LEFT JOIN expense_items i ON i.expense_id = e.id AND i.line_index = json_extract(share.value, '$.item_index')
        LEFT JOIN friends payer ON payer.id = json_extract(share.value, '$.payer_friend_id') AND payer.connection_status = 'accepted'
        LEFT JOIN friends debtor ON debtor.id = json_extract(share.value, '$.debtor_friend_id') AND debtor.connection_status = 'accepted'
        WHERE i.id IS NULL
          OR (json_extract(share.value, '$.payer_friend_id') IS NOT NULL AND payer.id IS NULL)
          OR (json_extract(share.value, '$.debtor_friend_id') IS NOT NULL AND debtor.id IS NULL)
      );
      INSERT INTO expense_item_payments (expense_item_id, payer_friend_id, debtor_friend_id, payer_cloud_id, debtor_cloud_id, counterparty_id,
        payer_label, debtor_label, share_quantity, share_amount, your_role, self_paid, approval_status, settlement_status,
        can_confirm, offline_debtor)
      SELECT i.id, payer.id, debtor.id, payer.cloud_user_id, debtor.cloud_user_id,
        CASE WHEN payer.id IS NULL THEN debtor.id WHEN debtor.id IS NULL THEN payer.id END,
        coalesce(payer.name, json_extract(share.value, '$.payer_label')),
        coalesce(debtor.name, json_extract(share.value, '$.debtor_label')),
        json_extract(share.value, '$.share_quantity'), json_extract(share.value, '$.share_amount'),
        CASE WHEN payer.id IS NULL AND debtor.id IS NULL THEN 'self' WHEN payer.id IS debtor.id THEN 'observer'
          WHEN payer.id IS NULL THEN 'payer' WHEN debtor.id IS NULL THEN 'debtor' ELSE 'observer' END,
        payer.id IS debtor.id,
        CASE WHEN payer.cloud_user_id IS NULL AND debtor.cloud_user_id IS NULL THEN 'accepted' ELSE 'pending' END,
        CASE WHEN payer.id IS debtor.id THEN 'paid' ELSE 'unpaid' END,
        payer.cloud_user_id IS NULL,
        CASE WHEN debtor.id IS NULL THEN e.created_by_user_id IS NULL ELSE debtor.cloud_user_id IS NULL END
      FROM json_each(NEW.payload, '$.item_payments') share
      JOIN expenses e ON ${expenseMatch} AND e.remote_creator_id IS NULL
      JOIN expense_items i ON i.expense_id = e.id AND i.line_index = json_extract(share.value, '$.item_index')
      LEFT JOIN friends payer ON payer.id = json_extract(share.value, '$.payer_friend_id')
      LEFT JOIN friends debtor ON debtor.id = json_extract(share.value, '$.debtor_friend_id')
      WHERE NOT EXISTS (SELECT 1 FROM expense_item_payments p JOIN expense_items pi ON pi.id = p.expense_item_id WHERE pi.expense_id = e.id);
`;

export const LEDGER_OPERATION_SQL = `
    CREATE TABLE IF NOT EXISTS expense_deletions (
      sync_id TEXT PRIMARY KEY,
      synced INTEGER NOT NULL DEFAULT 0
    );
    CREATE TRIGGER IF NOT EXISTS remember_expense_deletion BEFORE DELETE ON expenses
    WHEN OLD.remote_creator_id IS NULL AND OLD.created_by_user_id IS NOT NULL AND OLD.sync_id IS NOT NULL
    BEGIN
      INSERT OR IGNORE INTO expense_deletions(sync_id) VALUES (OLD.sync_id);
    END;

    CREATE TABLE IF NOT EXISTS ledger_operations (
      kind TEXT NOT NULL CHECK (kind IN ('receipt', 'splits', 'refresh_receipt')),
      payload TEXT NOT NULL CHECK (json_valid(payload))
    );
    CREATE TRIGGER IF NOT EXISTS save_receipt AFTER INSERT ON ledger_operations WHEN NEW.kind = 'receipt'
    BEGIN
      SELECT RAISE(ABORT, 'This receipt changed. Reopen it before editing.')
      WHERE json_type(NEW.payload, '$.replacement') = 'object'
        AND NOT EXISTS (SELECT 1 FROM expenses WHERE sync_id = json_extract(NEW.payload, '$.sync_id'))
        AND NOT EXISTS (
          SELECT 1 FROM expenses e WHERE e.id = json_extract(NEW.payload, '$.replacement.id')
          AND e.remote_creator_id IS NULL AND e.created_by_user_id IS json_extract(NEW.payload, '$.created_by_user_id')
          AND e.amount = json_extract(NEW.payload, '$.replacement.expected.amount')
          AND e.merchant = json_extract(NEW.payload, '$.replacement.expected.merchant')
          AND e.category = json_extract(NEW.payload, '$.replacement.expected.category')
          AND e.app_name IS json_extract(NEW.payload, '$.replacement.expected.app_name')
          AND e.notes IS json_extract(NEW.payload, '$.replacement.expected.notes')
          AND e.is_immutable = json_extract(NEW.payload, '$.replacement.expected.is_immutable')
          AND e.payment_state = json_extract(NEW.payload, '$.replacement.expected.payment_state')
        );
      SELECT RAISE(ABORT, 'A payment or an open query has locked changes to this split.')
      WHERE EXISTS (
        SELECT 1 FROM expense_items i JOIN expense_item_payments p ON p.expense_item_id = i.id
        WHERE i.expense_id = json_extract(NEW.payload, '$.replacement.id')
          AND ((p.self_paid = 0 AND p.settlement_status <> 'unpaid') OR (p.query_text IS NOT NULL AND p.query_reply IS NULL))
      ) OR EXISTS (
        SELECT 1 FROM expense_items i JOIN item_splits s ON s.expense_item_id = i.id
        WHERE i.expense_id = json_extract(NEW.payload, '$.replacement.id') AND s.item_payment_id IS NULL AND s.settlement_status <> 'unpaid'
      );
      INSERT INTO expenses (amount, merchant, category, app_name, source, timestamp, notes,
        paid_by_friend_id, payment_state, created_by_user_id, is_immutable, sync_id, synced_at, receipt_synced, personal_share)
      SELECT json_extract(NEW.payload, '$.amount'), json_extract(NEW.payload, '$.merchant'),
        json_extract(NEW.payload, '$.category'), json_extract(NEW.payload, '$.app_name'),
        json_extract(NEW.payload, '$.source'), json_extract(NEW.payload, '$.timestamp'), json_extract(NEW.payload, '$.notes'),
        json_extract(NEW.payload, '$.paid_by_friend_id'), json_extract(NEW.payload, '$.payment_state'),
        json_extract(NEW.payload, '$.created_by_user_id'), json_extract(NEW.payload, '$.is_immutable'),
        json_extract(NEW.payload, '$.sync_id'),
        CASE WHEN json_extract(NEW.payload, '$.from_cloud') THEN datetime('now') END,
        coalesce(json_extract(NEW.payload, '$.from_cloud'), 0), json_extract(NEW.payload, '$.personal_share')
      WHERE NOT EXISTS (SELECT 1 FROM expenses WHERE sync_id = json_extract(NEW.payload, '$.sync_id'))
        AND NOT EXISTS (SELECT 1 FROM expense_deletions WHERE sync_id = json_extract(NEW.payload, '$.sync_id'));

      INSERT INTO expense_items (expense_id, item_name, unit_price, quantity, is_summary, line_index, payer_label)
      SELECT e.id, json_extract(line.value, '$.item_name'), json_extract(line.value, '$.unit_price'),
        json_extract(line.value, '$.quantity'), coalesce(json_extract(line.value, '$.is_summary'), 0),
        CASE WHEN NOT coalesce(json_extract(line.value, '$.is_summary'), 0) THEN line.key END,
        json_extract(line.value, '$.payer_label')
      FROM json_each(NEW.payload, '$.items') line JOIN expenses e ON e.sync_id = json_extract(NEW.payload, '$.sync_id')
      WHERE changes() = 1 ORDER BY line.key;

      INSERT INTO ledger_operations (kind, payload)
      SELECT 'splits', json_object('expenseId', e.id, 'personalShare', e.personal_share, 'splits', (
        SELECT json_group_array(json_object(
          'expense_item_id', i.id,
          'friend_id', json_extract(split.value, '$.friend_id'),
          'share_quantity', json_extract(split.value, '$.share_quantity'),
          'share_amount', json_extract(split.value, '$.share_amount'),
          'direction', json_extract(split.value, '$.direction')
        )) FROM json_each(NEW.payload, '$.split_lines') split
        LEFT JOIN (SELECT id, row_number() OVER (ORDER BY id) - 1 AS item_index
          FROM expense_items WHERE expense_id = e.id) i
          ON i.item_index = json_extract(split.value, '$.item_index')
      ))
      FROM expenses e WHERE e.sync_id = json_extract(NEW.payload, '$.sync_id')
        AND changes() > 0 AND json_type(NEW.payload, '$.split_lines') = 'array';

      ${insertItemPayments("e.sync_id = json_extract(NEW.payload, '$.sync_id')")}
      DELETE FROM expenses WHERE id = json_extract(NEW.payload, '$.replacement.id')
        AND remote_creator_id IS NULL AND created_by_user_id IS json_extract(NEW.payload, '$.created_by_user_id')
        AND sync_id IS NOT json_extract(NEW.payload, '$.sync_id')
        AND EXISTS (SELECT 1 FROM expenses WHERE sync_id = json_extract(NEW.payload, '$.sync_id'));
      DELETE FROM ledger_operations WHERE rowid = NEW.rowid;
    END;

    CREATE TRIGGER IF NOT EXISTS replace_local_splits AFTER INSERT ON ledger_operations WHEN NEW.kind = 'splits'
    BEGIN
      SELECT RAISE(ABORT, 'You can only split an expense from your own ledger.')
      WHERE NOT EXISTS (
        SELECT 1 FROM expenses e WHERE e.id = json_extract(NEW.payload, '$.expenseId')
          AND e.remote_creator_id IS NULL
      );
      SELECT RAISE(ABORT, 'A published split must be withdrawn before its shares can be reassigned.')
      WHERE EXISTS (
        SELECT 1 FROM item_splits s JOIN expense_items i ON i.id = s.expense_item_id
        WHERE i.expense_id = json_extract(NEW.payload, '$.expenseId') AND s.remote_split_id IS NOT NULL
      );
      SELECT RAISE(ABORT, 'This receipt has individual item payers and shares.')
      WHERE EXISTS (
        SELECT 1 FROM expense_item_payments p JOIN expense_items i ON i.id = p.expense_item_id
        WHERE i.expense_id = json_extract(NEW.payload, '$.expenseId')
      );
      SELECT RAISE(ABORT, 'Some selected items or friends are no longer available.')
      WHERE EXISTS (
        SELECT 1 FROM json_each(NEW.payload, '$.splits') entry
        LEFT JOIN expense_items i ON i.id = json_extract(entry.value, '$.expense_item_id')
          AND i.expense_id = json_extract(NEW.payload, '$.expenseId')
        LEFT JOIN friends f ON f.id = json_extract(entry.value, '$.friend_id')
          AND f.connection_status = 'accepted'
        WHERE i.id IS NULL OR f.id IS NULL
      );
      DELETE FROM item_splits WHERE expense_item_id IN (
        SELECT id FROM expense_items WHERE expense_id = json_extract(NEW.payload, '$.expenseId')
      );
      INSERT INTO item_splits (expense_item_id, friend_id, share_quantity, share_amount, direction, created_at, approval_status)
      SELECT json_extract(entry.value, '$.expense_item_id'), f.id,
        json_extract(entry.value, '$.share_quantity'), round(json_extract(entry.value, '$.share_amount'), 2),
        coalesce(json_extract(entry.value, '$.direction'), 'owed_to_me'), datetime('now'),
        CASE WHEN f.cloud_user_id IS NULL THEN 'accepted' ELSE 'pending' END
      FROM json_each(NEW.payload, '$.splits') entry
        JOIN friends f ON f.id = json_extract(entry.value, '$.friend_id');
      UPDATE expense_items SET line_index = numbered.position
      FROM (SELECT id, row_number() OVER (ORDER BY id) - 1 AS position FROM expense_items
        WHERE expense_id = json_extract(NEW.payload, '$.expenseId') AND is_summary = 0) numbered
      WHERE expense_items.id = numbered.id AND line_index IS NULL AND json_type(NEW.payload, '$.item_payments') = 'array';
      UPDATE expense_items SET payer_label = (
        SELECT json_extract(payment.value, '$.payer_label') FROM json_each(NEW.payload, '$.item_payments') payment
        WHERE json_extract(payment.value, '$.item_index') = expense_items.line_index LIMIT 1
      )
      WHERE expense_id = json_extract(NEW.payload, '$.expenseId') AND is_summary = 0
        AND json_type(NEW.payload, '$.item_payments') = 'array';
      ${insertItemPayments("e.id = json_extract(NEW.payload, '$.expenseId')")}
      UPDATE expenses
        SET personal_share = json_extract(NEW.payload, '$.personalShare'), synced_at = NULL,
            payment_state = CASE WHEN json_type(NEW.payload, '$.item_payments') = 'array' THEN 'paid' ELSE payment_state END
        WHERE id = json_extract(NEW.payload, '$.expenseId');
      DELETE FROM ledger_operations WHERE rowid = NEW.rowid;
    END;

    CREATE TRIGGER IF NOT EXISTS replace_remote_receipt AFTER INSERT ON ledger_operations WHEN NEW.kind = 'refresh_receipt'
    BEGIN
      -- Existing local split references are preserved. First-time downloads have no receipt yet.
      INSERT INTO expense_items (expense_id, item_name, unit_price, quantity, line_index, payer_label)
      SELECT e.id, json_extract(line.value, '$.item_name'), json_extract(line.value, '$.unit_price'),
        json_extract(line.value, '$.quantity'), line.key, json_extract(line.value, '$.payer_label')
      FROM json_each(NEW.payload, '$.items') line
        JOIN expenses e ON e.sync_id = json_extract(NEW.payload, '$.sync_id')
      WHERE NOT EXISTS (SELECT 1 FROM expense_items WHERE expense_id = e.id AND is_summary = 0);
      DELETE FROM ledger_operations WHERE rowid = NEW.rowid;
    END;
`;
