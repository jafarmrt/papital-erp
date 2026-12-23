-- Donated goods are said on the line itself (docs/rules/inventory.md «A Zero Price Is Donated Goods»):
-- donated: 1 when the user confirmed that this line of a receipt or purchase came free of charge. A line priced zero that is not
--   marked donated is refused from here on; the lines recorded before are left as they are and are listed for the owner in
--   «گزارش سلامت داده».
-- A new column with a default; no existing row is changed. Runs inside the Drizzle migrator transaction.
ALTER TABLE document_items ADD COLUMN IF NOT EXISTS donated integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE document_items DROP CONSTRAINT IF EXISTS chk_document_items_donated;
--> statement-breakpoint
ALTER TABLE document_items ADD CONSTRAINT chk_document_items_donated CHECK (donated IN (0, 1));
