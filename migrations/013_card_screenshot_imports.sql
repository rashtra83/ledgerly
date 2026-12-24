ALTER TABLE credit_card_statement_transactions
  RENAME TO credit_card_statement_transactions_v12;
ALTER TABLE credit_card_statements
  RENAME TO credit_card_statements_v12;

CREATE TABLE credit_card_statements (
  id TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  card_label TEXT NOT NULL,
  import_source TEXT NOT NULL CHECK (import_source IN ('pdf', 'screenshots')),
  activity_start TEXT NOT NULL,
  activity_end TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (fingerprint, card_label)
);

CREATE TABLE credit_card_statement_transactions (
  id TEXT PRIMARY KEY,
  statement_id TEXT NOT NULL REFERENCES credit_card_statements(id) ON DELETE CASCADE,
  transaction_date TEXT NOT NULL,
  description TEXT NOT NULL,
  merchant_key TEXT NOT NULL,
  merchant_name TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor <> 0),
  category TEXT NOT NULL CHECK (category IN (
    'Food & dining', 'Transport', 'Bills & utilities', 'Shopping',
    'Health', 'Entertainment', 'Home', 'Travel', 'Other'
  )),
  confirmed INTEGER NOT NULL DEFAULT 0 CHECK (confirmed IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);

INSERT INTO credit_card_statements
  (id, issuer, card_label, import_source, activity_start, activity_end, fingerprint, created_at)
SELECT id, issuer, issuer, 'pdf', activity_start, activity_end, fingerprint, created_at
FROM credit_card_statements_v12;

INSERT INTO credit_card_statement_transactions
  (id, statement_id, transaction_date, description, merchant_key, merchant_name, amount_minor, category, confirmed, sort_order)
SELECT id, statement_id, transaction_date, description, merchant_key, merchant_name, amount_minor, category, confirmed, sort_order
FROM credit_card_statement_transactions_v12;

DROP TABLE credit_card_statement_transactions_v12;
DROP TABLE credit_card_statements_v12;

CREATE INDEX credit_card_statement_transactions_statement_idx
  ON credit_card_statement_transactions(statement_id, transaction_date, sort_order);
