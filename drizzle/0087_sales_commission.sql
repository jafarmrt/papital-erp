-- v12: the monthly sales target and the commission of a seller (docs/rules/payroll.md «Sales Commission»):
-- sales_commission_terms: the percent, the monthly target and the bonus of a personnel from a day on; nobody has one at first.
-- piecework_payrolls.sales_commission: the commission the payslip pays; sales_commission_calculated: what the calculation gave
-- (NULL when none was calculated, as on every payslip before this migration); sales_commission_reason: why another amount is paid.
-- payroll_statutory_rates.is_commission_insured / is_commission_taxed: whether the commission counts for insurance and for tax in
-- that year; 1, as the bonus does, until the accountant says otherwise.
-- Account 7017 «هزینه پورسانت فروش». No existing amount moves. Runs inside the Drizzle migrator transaction.
CREATE TABLE IF NOT EXISTS sales_commission_terms (
  id serial PRIMARY KEY,
  personnel_id integer NOT NULL REFERENCES personnel(id),
  effective_from text NOT NULL,
  percent numeric(7, 4) NOT NULL DEFAULT 0,
  monthly_target numeric(18, 4) NOT NULL DEFAULT 0,
  target_bonus numeric(18, 4) NOT NULL DEFAULT 0,
  created_by_id integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  is_deleted integer NOT NULL DEFAULT 0,
  CONSTRAINT chk_sales_commission_terms_effective_from_datefmt CHECK (erp_date_text_ok(effective_from, 'iso'::text)),
  CONSTRAINT chk_sales_commission_terms_percent CHECK (percent BETWEEN 0 AND 100),
  CONSTRAINT chk_sales_commission_terms_monthly_target CHECK (monthly_target >= 0),
  CONSTRAINT chk_sales_commission_terms_target_bonus CHECK (target_bonus >= 0 AND (target_bonus = 0 OR monthly_target > 0)),
  CONSTRAINT chk_sales_commission_terms_is_deleted_flag CHECK (is_deleted = ANY (ARRAY[0, 1]))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_commission_terms_active ON sales_commission_terms (personnel_id, effective_from) WHERE is_deleted = 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sales_commission_terms_personnel_id ON sales_commission_terms (personnel_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sales_commission_terms_created_by_id ON sales_commission_terms (created_by_id) WHERE created_by_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE piecework_payrolls ADD COLUMN IF NOT EXISTS sales_commission numeric(18, 4) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE piecework_payrolls ADD COLUMN IF NOT EXISTS sales_commission_calculated numeric(18, 4);
--> statement-breakpoint
ALTER TABLE piecework_payrolls ADD COLUMN IF NOT EXISTS sales_commission_reason text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE piecework_payrolls DROP CONSTRAINT IF EXISTS chk_piecework_payrolls_sales_commission;
--> statement-breakpoint
ALTER TABLE piecework_payrolls ADD CONSTRAINT chk_piecework_payrolls_sales_commission
  CHECK (sales_commission >= 0 AND (sales_commission_calculated IS NULL OR sales_commission_calculated >= 0));
--> statement-breakpoint
ALTER TABLE payroll_statutory_rates ADD COLUMN IF NOT EXISTS is_commission_insured integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE payroll_statutory_rates ADD COLUMN IF NOT EXISTS is_commission_taxed integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE payroll_statutory_rates DROP CONSTRAINT IF EXISTS chk_payroll_statutory_rates_is_commission_insured_flag;
--> statement-breakpoint
ALTER TABLE payroll_statutory_rates ADD CONSTRAINT chk_payroll_statutory_rates_is_commission_insured_flag CHECK (is_commission_insured = ANY (ARRAY[0, 1]));
--> statement-breakpoint
ALTER TABLE payroll_statutory_rates DROP CONSTRAINT IF EXISTS chk_payroll_statutory_rates_is_commission_taxed_flag;
--> statement-breakpoint
ALTER TABLE payroll_statutory_rates ADD CONSTRAINT chk_payroll_statutory_rates_is_commission_taxed_flag CHECK (is_commission_taxed = ANY (ARRAY[0, 1]));
--> statement-breakpoint
-- The account the commission is posted to, for an install whose chart already has its general account; a new install gets it from
-- the standard chart. An install that already uses the code keeps its account (the mapping page can point the concept elsewhere).
INSERT INTO accounts (code, name, level, parent_id, account_type, nature, is_system, is_active, is_deleted)
SELECT '7017', 'هزینه پورسانت فروش', 'subsidiary', parent.id, 'expense', 'debit', 1, 1, 0
FROM (SELECT id FROM accounts WHERE code = '70' AND is_deleted = 0 ORDER BY id LIMIT 1) parent
WHERE NOT EXISTS (SELECT 1 FROM accounts existing WHERE existing.code = '7017' AND existing.is_deleted = 0);
