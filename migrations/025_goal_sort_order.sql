ALTER TABLE goals ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;

WITH ordered AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY created_at, name, id) - 1 AS position
  FROM goals
)
UPDATE goals SET sort_order = (SELECT position FROM ordered WHERE ordered.id = goals.id);
