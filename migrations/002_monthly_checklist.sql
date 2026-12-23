ALTER TABLE budget_items
ADD COLUMN amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (amount_minor >= 0);

ALTER TABLE budget_items
ADD COLUMN completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1));

UPDATE budget_items
SET amount_minor = CASE
  WHEN actual_minor > 0 THEN actual_minor
  ELSE planned_minor
END,
completed = CASE
  WHEN planned_minor > 0 AND actual_minor >= planned_minor THEN 1
  ELSE 0
END;
