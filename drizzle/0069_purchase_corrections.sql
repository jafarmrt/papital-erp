-- The price of a receipt or purchase corrected after its goods entered the stock (docs/rules/inventory.md «Correction of a
-- Purchase Price»): the correction with its day, reason, supplier difference and voucher, and one line for each corrected
-- line of the document, with what each Kardex row carried of it. The document itself is not changed.
-- New tables; no existing row is read or changed. Runs inside the Drizzle migrator transaction.
CREATE TABLE IF NOT EXISTS purchase_corrections (
  id serial PRIMARY KEY,
  document_id integer NOT NULL REFERENCES documents(id),
  date text NOT NULL,
  reason text NOT NULL,
  party_id integer REFERENCES customers(id),
  party_name text NOT NULL DEFAULT '',
  currency text NOT NULL DEFAULT 'IRR',
  exchange_rate numeric(18,4) NOT NULL DEFAULT 1,
  amount numeric(18,4) NOT NULL,
  goods_rial numeric(18,4) NOT NULL,
  stock_rial numeric(18,4) NOT NULL,
  voucher_id integer REFERENCES journal_vouchers(id),
  created_by_id integer REFERENCES users(id),
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_purchase_corrections_date_datefmt CHECK (erp_date_text_ok(date, 'iso'::text)),
  CONSTRAINT chk_purchase_corrections_reason CHECK (btrim(reason) <> '')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_corrections_document ON purchase_corrections (document_id, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_corrections_date ON purchase_corrections (date);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_corrections_voucher ON purchase_corrections (voucher_id) WHERE voucher_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_corrections_party_id ON purchase_corrections (party_id) WHERE party_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_corrections_created_by_id ON purchase_corrections (created_by_id) WHERE created_by_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS purchase_correction_lines (
  id serial PRIMARY KEY,
  correction_id integer NOT NULL REFERENCES purchase_corrections(id),
  document_item_id integer NOT NULL REFERENCES document_items(id),
  item_id integer NOT NULL REFERENCES items(id),
  old_unit_price numeric(18,4) NOT NULL,
  old_discount numeric(18,4) NOT NULL,
  new_unit_price numeric(18,4) NOT NULL,
  new_discount numeric(18,4) NOT NULL,
  donated integer NOT NULL DEFAULT 0,
  amount numeric(18,4) NOT NULL,
  goods_rial numeric(18,4) NOT NULL,
  stock_rial numeric(18,4) NOT NULL,
  transaction_id integer REFERENCES transactions(id),
  CONSTRAINT chk_purchase_correction_lines_donated CHECK (donated IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_correction_lines_line ON purchase_correction_lines (correction_id, document_item_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_correction_lines_document_item ON purchase_correction_lines (document_item_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_correction_lines_item ON purchase_correction_lines (item_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_correction_lines_transaction ON purchase_correction_lines (transaction_id) WHERE transaction_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS purchase_correction_shares (
  id serial PRIMARY KEY,
  line_id integer NOT NULL REFERENCES purchase_correction_lines(id),
  transaction_id integer NOT NULL REFERENCES transactions(id),
  use text NOT NULL,
  quantity numeric(18,4) NOT NULL,
  amount numeric(18,4) NOT NULL,
  variance numeric(18,4) NOT NULL DEFAULT 0,
  CONSTRAINT chk_purchase_correction_shares_quantity CHECK (quantity > 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_correction_shares_line ON purchase_correction_shares (line_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_correction_shares_transaction ON purchase_correction_shares (transaction_id);
