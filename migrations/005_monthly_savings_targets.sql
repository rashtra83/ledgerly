CREATE TABLE monthly_savings_targets (
  id TEXT PRIMARY KEY,
  month TEXT NOT NULL REFERENCES budget_months(month) ON DELETE CASCADE,
  name TEXT NOT NULL,
  target_minor INTEGER NOT NULL CHECK (target_minor > 0),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX monthly_savings_targets_month_idx ON monthly_savings_targets(month, sort_order);

ALTER TABLE transactions
ADD COLUMN savings_target_id TEXT REFERENCES monthly_savings_targets(id) ON DELETE SET NULL;
