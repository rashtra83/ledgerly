CREATE TABLE monthly_extra_money (
  id TEXT PRIMARY KEY,
  month TEXT NOT NULL REFERENCES budget_months(month) ON DELETE CASCADE,
  name TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX monthly_extra_money_month_idx ON monthly_extra_money(month);
