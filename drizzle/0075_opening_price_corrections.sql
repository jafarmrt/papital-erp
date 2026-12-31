-- The price of the opening stock of an item put right after the goods moved (docs/rules/inventory.md «Correction of the Price
-- of Opening Stock»): one more kind of the corrections, `opening`. Opening stock has no document, so such a correction names
-- none, and its lines name the opening row of the Kardex in the place of a document line.
-- New column and wider checks; the corrections recorded so far keep their document and their lines, and the new checks hold
-- for all of them. Runs inside the Drizzle migrator transaction.
ALTER TABLE purchase_corrections ALTER COLUMN document_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE purchase_corrections DROP CONSTRAINT IF EXISTS chk_purchase_corrections_kind;
--> statement-breakpoint
ALTER TABLE purchase_corrections ADD CONSTRAINT chk_purchase_corrections_kind CHECK (
  (kind = 'price' AND document_id IS NOT NULL AND title = '' AND basis IS NULL AND cancels_id IS NULL)
  OR (kind = 'cost' AND document_id IS NOT NULL AND btrim(title) <> '' AND basis IS NOT NULL AND basis IN ('value', 'quantity') AND party_id IS NOT NULL)
  OR (kind = 'opening' AND document_id IS NULL AND title = '' AND basis IS NULL AND cancels_id IS NULL AND party_id IS NULL AND amount = 0)
);
--> statement-breakpoint
ALTER TABLE purchase_correction_lines ALTER COLUMN document_item_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE purchase_correction_lines ADD COLUMN IF NOT EXISTS opening_transaction_id integer REFERENCES transactions(id);
--> statement-breakpoint
ALTER TABLE purchase_correction_lines DROP CONSTRAINT IF EXISTS chk_purchase_correction_lines_of;
--> statement-breakpoint
ALTER TABLE purchase_correction_lines ADD CONSTRAINT chk_purchase_correction_lines_of CHECK ((document_item_id IS NULL) <> (opening_transaction_id IS NULL));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_correction_lines_opening ON purchase_correction_lines (correction_id, opening_transaction_id) WHERE opening_transaction_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_correction_lines_opening ON purchase_correction_lines (opening_transaction_id) WHERE opening_transaction_id IS NOT NULL;
