ALTER TABLE budget_months
ADD COLUMN salary_received_minor INTEGER NOT NULL DEFAULT 0 CHECK (salary_received_minor >= 0);
