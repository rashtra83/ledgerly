ALTER TABLE accounts ADD COLUMN is_retirement_account INTEGER NOT NULL DEFAULT 0 CHECK (is_retirement_account IN (0, 1) AND (is_retirement_account = 0 OR type <> 'Credit card'));
