-- Salary by effective date (docs/rules/payroll.md «Salary by Its Start Day»):
-- personnel_salary_terms: the salaries of a personnel by their start day. A payslip takes, for each day it covers, the salary
--   in force on that day. A personnel has rows here only once a second salary was entered; then every salary is a row, the
--   first with effective_from '' (from the start of the cooperation), and the last one is also the salary of the dossier
--   (personnel.salary_type, personnel.monthly_salary). A changed list soft-deletes the rows it replaces.
-- A new, empty table; no existing row is changed, and every personnel keeps the one salary of the dossier for every day.
-- Runs inside the Drizzle migrator transaction.
CREATE TABLE IF NOT EXISTS personnel_salary_terms (
  id serial PRIMARY KEY,
  personnel_id integer NOT NULL REFERENCES personnel(id),
  effective_from text NOT NULL DEFAULT '',
  salary_type text NOT NULL DEFAULT 'none',
  monthly_salary numeric(18, 4) NOT NULL DEFAULT 0,
  created_by_id integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  is_deleted integer NOT NULL DEFAULT 0,
  CONSTRAINT chk_personnel_salary_terms_effective_from CHECK (effective_from = '' OR effective_from ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT chk_personnel_salary_terms_type CHECK (salary_type IN ('none', 'piecework', 'monthly_fixed', 'mixed')),
  CONSTRAINT chk_personnel_salary_terms_salary CHECK (monthly_salary >= 0),
  CONSTRAINT chk_personnel_salary_terms_is_deleted_flag CHECK (is_deleted IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_personnel_salary_terms_active ON personnel_salary_terms (personnel_id, effective_from) WHERE is_deleted = 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_personnel_salary_terms_personnel_id ON personnel_salary_terms (personnel_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_personnel_salary_terms_created_by_id ON personnel_salary_terms (created_by_id) WHERE created_by_id IS NOT NULL;
