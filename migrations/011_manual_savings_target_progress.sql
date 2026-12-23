ALTER TABLE monthly_savings_targets
ADD COLUMN manual_saved_minor INTEGER CHECK (manual_saved_minor IS NULL OR manual_saved_minor >= 0);
