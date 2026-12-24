ALTER TABLE budget_items ADD COLUMN allocation_type TEXT
  CHECK (allocation_type IS NULL OR (section = 'plan' AND allocation_type IN ('needs', 'wants', 'savings')));
