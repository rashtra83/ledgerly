ALTER TABLE budget_items ADD COLUMN link_config TEXT;

CREATE TABLE plan_completions (
  id TEXT PRIMARY KEY,
  budget_item_id TEXT UNIQUE REFERENCES budget_items(id) ON DELETE SET NULL,
  month TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('new_holding', 'existing_holding', 'loan_payment')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  action_date TEXT NOT NULL,
  holding_id TEXT REFERENCES investment_holdings(id) ON DELETE SET NULL,
  source_account_id TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX plan_completions_month_idx ON plan_completions(month);
