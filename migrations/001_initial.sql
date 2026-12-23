CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  display_name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  updated_at TEXT NOT NULL
);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Checking', 'Savings', 'Cash', 'Credit card', 'Investment', 'Other')),
  institution TEXT NOT NULL DEFAULT '',
  opening_balance_minor INTEGER NOT NULL DEFAULT 0 CHECK (opening_balance_minor >= 0),
  created_at TEXT NOT NULL
);

CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  target_minor INTEGER NOT NULL CHECK (target_minor >= 0),
  saved_minor INTEGER NOT NULL DEFAULT 0 CHECK (saved_minor >= 0),
  created_at TEXT NOT NULL
);

CREATE TABLE investment_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  frequency TEXT NOT NULL,
  contribution_minor INTEGER NOT NULL DEFAULT 0 CHECK (contribution_minor >= 0),
  contributed_minor INTEGER NOT NULL DEFAULT 0 CHECK (contributed_minor >= 0),
  created_at TEXT NOT NULL
);

CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'transfer')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  transaction_date TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
  destination_account_id TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  CHECK (
    (type = 'transfer' AND account_id IS NOT NULL AND destination_account_id IS NOT NULL AND account_id <> destination_account_id)
    OR
    (type <> 'transfer' AND destination_account_id IS NULL)
  )
);
CREATE INDEX transactions_date_idx ON transactions(transaction_date);
CREATE INDEX transactions_account_idx ON transactions(account_id);
CREATE INDEX transactions_destination_idx ON transactions(destination_account_id);

CREATE TABLE budget_months (
  month TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);

CREATE TABLE budget_items (
  id TEXT PRIMARY KEY,
  month TEXT NOT NULL REFERENCES budget_months(month) ON DELETE CASCADE,
  section TEXT NOT NULL CHECK (section IN ('plan', 'personal', 'credit_card')),
  label TEXT NOT NULL,
  planned_minor INTEGER NOT NULL DEFAULT 0 CHECK (planned_minor >= 0),
  actual_minor INTEGER NOT NULL DEFAULT 0 CHECK (actual_minor >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX budget_items_month_section_idx ON budget_items(month, section, sort_order);

INSERT INTO profile (id, display_name, currency, updated_at)
VALUES (1, 'Rashtra', 'INR', CURRENT_TIMESTAMP);
