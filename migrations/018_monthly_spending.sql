CREATE TABLE monthly_spending (
  id TEXT PRIMARY KEY,
  month TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX monthly_spending_month_idx ON monthly_spending(month, category);
