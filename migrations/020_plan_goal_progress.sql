ALTER TABLE plan_completions RENAME TO previous_plan_completions;
CREATE TABLE plan_completions (
  id TEXT PRIMARY KEY,
  budget_item_id TEXT UNIQUE REFERENCES budget_items(id) ON DELETE SET NULL,
  month TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('new_holding', 'existing_holding', 'loan_payment', 'goal_progress')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  action_date TEXT NOT NULL,
  holding_id TEXT REFERENCES investment_holdings(id) ON DELETE SET NULL,
  source_account_id TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
  goal_id TEXT REFERENCES goals(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
INSERT INTO plan_completions (id, budget_item_id, month, label, kind, amount_minor, action_date, holding_id, source_account_id, created_at)
SELECT id, budget_item_id, month, label, kind, amount_minor, action_date, holding_id, source_account_id, created_at
FROM previous_plan_completions;
DROP TABLE previous_plan_completions;
CREATE INDEX plan_completions_month_idx ON plan_completions(month);
CREATE INDEX plan_completions_goal_idx ON plan_completions(goal_id);
