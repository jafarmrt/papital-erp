-- v12 request 20: a purchase on credit that no warehouse receipt records (freight, a service, a piece of equipment), and a
-- purchase whose supplier a colleague paid from their own pocket.
--
-- credit_purchases: one row, one account, its draft voucher (debit the account, credit the supplier). What is left to pay is
-- never stored: the amount less the live parts of settlement_allocations on it.
-- settlement_allocations: a part now sits on a document or on a credit purchase (exactly one), and may come from a colleague
-- expense (exactly one source, as before). Every existing row has its document and its source, so no row is changed.
-- colleague_expenses.supplier_id: the supplier whose debt the colleague paid; null for an expense of the older kind.
-- Runs inside the Drizzle migrator transaction.

CREATE TABLE IF NOT EXISTS credit_purchases (
  id serial PRIMARY KEY,
  supplier_id integer NOT NULL REFERENCES customers(id),
  date text NOT NULL,
  reference text NOT NULL DEFAULT '',
  reference_key text NOT NULL DEFAULT '',
  account_id integer NOT NULL REFERENCES accounts(id),
  project_id integer REFERENCES production_projects(id),
  amount numeric(18,4) NOT NULL,
  description text NOT NULL DEFAULT '',
  voucher_id integer REFERENCES journal_vouchers(id),
  status text NOT NULL DEFAULT 'active',
  void_reason text NOT NULL DEFAULT '',
  voided_at timestamptz,
  voided_by_id integer REFERENCES users(id),
  created_by_id integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_credit_purchases_date_datefmt CHECK (erp_date_text_ok(date, 'iso'::text)),
  CONSTRAINT chk_credit_purchases_amount CHECK (amount > 0),
  CONSTRAINT chk_credit_purchases_status CHECK (status IN ('active', 'voided'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_credit_purchases_supplier ON credit_purchases (supplier_id, date);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_credit_purchases_account_id ON credit_purchases (account_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_credit_purchases_project_id ON credit_purchases (project_id) WHERE project_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_purchases_voucher ON credit_purchases (voucher_id) WHERE voucher_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_credit_purchases_created_by_id ON credit_purchases (created_by_id) WHERE created_by_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_credit_purchases_voided_by_id ON credit_purchases (voided_by_id) WHERE voided_by_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE colleague_expenses ADD COLUMN IF NOT EXISTS supplier_id integer REFERENCES customers(id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_colleague_expenses_supplier_id ON colleague_expenses (supplier_id) WHERE supplier_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE settlement_allocations ALTER COLUMN document_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE settlement_allocations ADD COLUMN IF NOT EXISTS credit_purchase_id integer REFERENCES credit_purchases(id);
--> statement-breakpoint
ALTER TABLE settlement_allocations ADD COLUMN IF NOT EXISTS colleague_expense_id integer REFERENCES colleague_expenses(id);
--> statement-breakpoint
ALTER TABLE settlement_allocations ADD CONSTRAINT chk_settlement_allocations_one_target CHECK (num_nonnulls(document_id, credit_purchase_id) = 1);
--> statement-breakpoint
-- a part has exactly one source: a treasury row, a cheque, the colleague's running account or a colleague expense
ALTER TABLE settlement_allocations DROP CONSTRAINT IF EXISTS chk_settlement_allocations_one_source;
--> statement-breakpoint
ALTER TABLE settlement_allocations ADD CONSTRAINT chk_settlement_allocations_one_source CHECK (
  num_nonnulls(treasury_transaction_id, cheque_id, running_account_personnel_id, colleague_expense_id) = 1
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_settlement_allocations_credit_purchase_id ON settlement_allocations (credit_purchase_id) WHERE credit_purchase_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_settlement_allocations_colleague_expense_id ON settlement_allocations (colleague_expense_id) WHERE colleague_expense_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_settlement_allocations_treasury_credit ON settlement_allocations (treasury_transaction_id, credit_purchase_id)
  WHERE is_deleted = 0 AND treasury_transaction_id IS NOT NULL AND credit_purchase_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_settlement_allocations_cheque_credit ON settlement_allocations (cheque_id, credit_purchase_id)
  WHERE is_deleted = 0 AND cheque_id IS NOT NULL AND credit_purchase_id IS NOT NULL;
