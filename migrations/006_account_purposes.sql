ALTER TABLE accounts
ADD COLUMN purpose TEXT NOT NULL DEFAULT 'General savings'
CHECK (purpose IN ('General savings', 'Monthly spending', 'Annual reserve'));
