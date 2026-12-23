ALTER TABLE investment_holdings
ADD COLUMN goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL;

CREATE INDEX investment_holdings_goal_idx ON investment_holdings(goal_id);
