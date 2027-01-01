-- v12: a monthly budget beside the actual figures, and the cost centre of an expense.
--
-- `budgets` is one row per Jalali year and `budget_amounts` one amount per month of a row of it: the sales, an expense account or
-- the goods bought for the stock. An empty amount is no budget. Nothing that pays or posts reads them.
-- `cost_centers` are the parts of the business an expense can be for, with five to start from; their names can be changed.
-- `journal_voucher_items.cost_center_id` is the centre of one voucher row, empty on every existing row: no existing row is
-- changed, and a row without a centre is «عمومی» in the report.
-- Runs inside the Drizzle migrator transaction.

CREATE TABLE IF NOT EXISTS budgets (
  year integer PRIMARY KEY,
  version integer NOT NULL DEFAULT 1,
  updated_by_id integer REFERENCES users(id),
  updated_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_budgets_year CHECK (year BETWEEN 1300 AND 1499)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_budgets_updated_by_id ON budgets (updated_by_id) WHERE updated_by_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS budget_amounts (
  id serial PRIMARY KEY,
  year integer NOT NULL REFERENCES budgets(year),
  month integer NOT NULL,
  kind text NOT NULL,
  account_id integer REFERENCES accounts(id),
  amount numeric(18, 4),
  CONSTRAINT chk_budget_amounts_month CHECK (month BETWEEN 1 AND 12),
  CONSTRAINT chk_budget_amounts_kind CHECK (kind IN ('sales', 'expense', 'purchase') AND (kind = 'expense') = (account_id IS NOT NULL)),
  CONSTRAINT chk_budget_amounts_amount CHECK (amount IS NULL OR amount >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_budget_amounts_expense ON budget_amounts (year, account_id, month) WHERE account_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_budget_amounts_other ON budget_amounts (year, kind, month) WHERE account_id IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_budget_amounts_year ON budget_amounts (year);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_budget_amounts_account_id ON budget_amounts (account_id) WHERE account_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS cost_centers (
  id serial PRIMARY KEY,
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active integer NOT NULL DEFAULT 1,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_cost_centers_name CHECK (btrim(name) <> ''),
  CONSTRAINT chk_cost_centers_is_active_flag CHECK (is_active IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_cost_centers_name ON cost_centers (name);
--> statement-breakpoint
INSERT INTO cost_centers (name, sort_order)
VALUES ('کارگاه', 1), ('دفتر', 2), ('فروش', 3), ('سایت', 4), ('نمایشگاه و رویداد', 5)
ON CONFLICT (name) DO NOTHING;
--> statement-breakpoint
ALTER TABLE journal_voucher_items ADD COLUMN IF NOT EXISTS cost_center_id integer REFERENCES cost_centers(id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_journal_voucher_items_cost_center_id ON journal_voucher_items (cost_center_id) WHERE cost_center_id IS NOT NULL;
