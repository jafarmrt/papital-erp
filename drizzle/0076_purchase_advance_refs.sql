-- v12 request 18: a past supplier payment made before the goods came in, waiting for the purchase receipt it paid.
--
-- The «هزینه‌ها» sheet names a purchase by the supplier's invoice number. When no receipt has that number yet and the user
-- says that the goods have not come in, the payment is recorded on account and its numbers are kept here; the receipt that
-- the warehouse import records with one of them later is settled from it. One payment may name several numbers, so the row
-- is keyed by the payment and the number. What is still waiting is always worked out from the live payment, its parts on
-- documents and the live receipts, never stored. New table only; no existing row is read or changed.
-- Runs inside the Drizzle migrator transaction.

CREATE TABLE IF NOT EXISTS purchase_advance_refs (
  treasury_transaction_id integer NOT NULL REFERENCES treasury_transactions(id),
  supplier_id integer NOT NULL REFERENCES customers(id),
  excel_ref text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchase_advance_refs_pkey PRIMARY KEY (treasury_transaction_id, excel_ref),
  CONSTRAINT chk_purchase_advance_refs_excel_ref CHECK (length(trim(excel_ref)) > 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_advance_refs_supplier_ref ON purchase_advance_refs (supplier_id, excel_ref);
