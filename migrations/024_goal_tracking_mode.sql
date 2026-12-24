ALTER TABLE goals ADD COLUMN tracking_mode TEXT NOT NULL DEFAULT 'balance' CHECK (tracking_mode IN ('balance', 'annual_funding'));
ALTER TABLE goals ADD COLUMN funding_year INTEGER CHECK (funding_year IS NULL OR funding_year BETWEEN 1900 AND 9999);
