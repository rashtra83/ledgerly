CREATE TABLE credit_card_statements (
  id TEXT PRIMARY KEY,
  issuer TEXT NOT NULL CHECK (issuer = 'HDFC Bank'),
  activity_start TEXT NOT NULL,
  activity_end TEXT NOT NULL,
  fingerprint TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE merchant_category_rules (
  merchant_key TEXT PRIMARY KEY,
  merchant_name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN (
    'Food & dining', 'Transport', 'Bills & utilities', 'Shopping',
    'Health', 'Entertainment', 'Home', 'Travel', 'Other'
  )),
  updated_at TEXT NOT NULL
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
CREATE INDEX credit_card_statement_transactions_statement_idx
  ON credit_card_statement_transactions(statement_id, transaction_date, sort_order);
