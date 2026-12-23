CREATE TABLE investment_holdings (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Stocks', 'Mutual funds', 'Fixed deposit', 'Gold', 'ESPP', 'Other')),
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  current_value_minor INTEGER NOT NULL DEFAULT 0 CHECK (current_value_minor >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX investment_holdings_account_idx ON investment_holdings(account_id);
