ALTER TABLE monthly_extra_money ADD COLUMN goal_id TEXT REFERENCES goals(id) ON DELETE RESTRICT;
ALTER TABLE monthly_extra_money ADD COLUMN activity_date TEXT;
ALTER TABLE goal_activities ADD COLUMN extra_money_id TEXT REFERENCES monthly_extra_money(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX goal_activity_extra_money_idx ON goal_activities(extra_money_id) WHERE extra_money_id IS NOT NULL;
