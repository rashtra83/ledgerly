CREATE TEMP TABLE preserved_holding_links AS
SELECT id, holding_id FROM plan_completions WHERE holding_id IS NOT NULL;

CREATE TABLE investment_holdings_v26 (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Stocks', 'Mutual funds', 'Fixed deposit', 'Gold', 'ESPP', 'EPF', 'Other', 'Savings')),
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  current_value_minor INTEGER NOT NULL DEFAULT 0 CHECK (current_value_minor >= 0),
  created_at TEXT NOT NULL,
  goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL,
  investment_date TEXT
);

INSERT INTO investment_holdings_v26
  (id, name, type, account_id, current_value_minor, created_at, goal_id, investment_date)
SELECT id, name, type, account_id, current_value_minor, created_at, goal_id, investment_date
FROM investment_holdings;

DROP TABLE investment_holdings;
ALTER TABLE investment_holdings_v26 RENAME TO investment_holdings;
CREATE INDEX investment_holdings_account_idx ON investment_holdings(account_id);
CREATE INDEX investment_holdings_goal_idx ON investment_holdings(goal_id);

UPDATE plan_completions
SET holding_id = (SELECT holding_id FROM preserved_holding_links WHERE id = plan_completions.id)
WHERE id IN (SELECT id FROM preserved_holding_links);
DROP TABLE preserved_holding_links;
