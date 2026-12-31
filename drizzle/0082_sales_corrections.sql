-- v12 request 9: the price of a final sales invoice put right by a document of its own.
--
-- The invoice keeps its number, day, goods and issue price. Each correction is a row of its own: its day and reason, what it
-- adds to (or takes from) sales, discount and VAT in the currency of the invoice, its voucher, and the new price and discount of
-- each corrected line. The price of a line now is that of its last correction; a wrong one is put back by the next. The rows are
-- never changed or deleted. New tables only; no existing row is read or changed, so an invoice of before has no correction.
-- Runs inside the Drizzle migrator transaction.

CREATE TABLE IF NOT EXISTS sales_corrections (
  id serial PRIMARY KEY,
  document_id integer NOT NULL REFERENCES documents(id),
  date text NOT NULL,
  reason text NOT NULL,
  currency text NOT NULL DEFAULT 'IRR',
  exchange_rate numeric(18, 4) NOT NULL DEFAULT 1,
  gross_amount numeric(18, 4) NOT NULL,
  discount_amount numeric(18, 4) NOT NULL,
  vat_amount numeric(18, 4) NOT NULL DEFAULT 0,
  amount numeric(18, 4) NOT NULL,
  voucher_id integer REFERENCES journal_vouchers(id),
  created_by_id integer REFERENCES users(id),
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_sales_corrections_date_datefmt CHECK (erp_date_text_ok(date, 'iso'::text)),
  CONSTRAINT chk_sales_corrections_reason CHECK (btrim(reason) <> ''),
  CONSTRAINT chk_sales_corrections_amount CHECK (amount = gross_amount - discount_amount + vat_amount)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sales_corrections_document ON sales_corrections (document_id, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sales_corrections_date ON sales_corrections (date);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_corrections_voucher ON sales_corrections (voucher_id) WHERE voucher_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sales_corrections_created_by_id ON sales_corrections (created_by_id) WHERE created_by_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sales_correction_lines (
  id serial PRIMARY KEY,
  correction_id integer NOT NULL REFERENCES sales_corrections(id),
  document_item_id integer NOT NULL REFERENCES document_items(id),
  item_id integer NOT NULL REFERENCES items(id),
  old_unit_price numeric(24, 10) NOT NULL,
  old_discount numeric(18, 4) NOT NULL,
  new_unit_price numeric(24, 10) NOT NULL,
  new_discount numeric(18, 4) NOT NULL,
  gross_amount numeric(18, 4) NOT NULL,
  discount_amount numeric(18, 4) NOT NULL,
  CONSTRAINT chk_sales_correction_lines_price CHECK (new_unit_price >= 0 AND new_discount >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_correction_lines_line ON sales_correction_lines (correction_id, document_item_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sales_correction_lines_document_item ON sales_correction_lines (document_item_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sales_correction_lines_item ON sales_correction_lines (item_id);
