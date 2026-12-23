CREATE TABLE budget_items_v4 (
  id TEXT PRIMARY KEY,
  month TEXT NOT NULL REFERENCES budget_months(month) ON DELETE CASCADE,
  section TEXT NOT NULL CHECK (section IN ('plan', 'personal', 'credit_card')),
  label TEXT NOT NULL,
  planned_minor INTEGER NOT NULL DEFAULT 0 CHECK (planned_minor >= 0),
  actual_minor INTEGER NOT NULL DEFAULT 0 CHECK (actual_minor >= 0),
  amount_minor INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  CHECK (section = 'plan' OR amount_minor >= 0)
);

INSERT INTO budget_items_v4 (rowid, id, month, section, label, planned_minor, actual_minor, amount_minor, completed, sort_order)
SELECT rowid, id, month, section, label, planned_minor, actual_minor, amount_minor, completed, sort_order
FROM budget_items;

DROP TABLE budget_items;
ALTER TABLE budget_items_v4 RENAME TO budget_items;
CREATE INDEX budget_items_month_section_idx ON budget_items(month, section, sort_order);
