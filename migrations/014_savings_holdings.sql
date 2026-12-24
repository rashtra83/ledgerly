CREATE TABLE investment_holdings_v14 (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Stocks', 'Mutual funds', 'Fixed deposit', 'Gold', 'ESPP', 'Other', 'Savings')),
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  current_value_minor INTEGER NOT NULL DEFAULT 0 CHECK (current_value_minor >= 0),
  created_at TEXT NOT NULL,
  goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL,
  investment_date TEXT
);

INSERT INTO investment_holdings_v14
  (id, name, type, account_id, current_value_minor, created_at, goal_id, investment_date)
SELECT id, name, type, account_id, current_value_minor, created_at, goal_id, investment_date
FROM investment_holdings;

DROP TABLE investment_holdings;
ALTER TABLE investment_holdings_v14 RENAME TO investment_holdings;
CREATE INDEX investment_holdings_account_idx ON investment_holdings(account_id);
CREATE INDEX investment_holdings_goal_idx ON investment_holdings(goal_id);
