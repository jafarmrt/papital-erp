-- v12: a percent discount on sales documents and the seller of an invoice (docs/rules/documents.md «Percent Discount» and
-- «Seller of an Invoice»):
-- document_items.discount_percent: the percent the line's discount amount was made from; NULL for an amount written by hand.
-- documents.discount_percent: the percent of the whole invoice, for its lines without a discount of their own; NULL for none.
-- customers.discount_percent: the percent the invoice form proposes for the customer; NULL for none.
-- documents.seller_personnel_id: the personnel who made the sale; NULL when none was named.
-- New columns only; no existing row is changed and no amount moves. Runs inside the Drizzle migrator transaction.
ALTER TABLE document_items ADD COLUMN IF NOT EXISTS discount_percent numeric(7, 4);
--> statement-breakpoint
ALTER TABLE document_items DROP CONSTRAINT IF EXISTS chk_document_items_discount_percent;
--> statement-breakpoint
ALTER TABLE document_items ADD CONSTRAINT chk_document_items_discount_percent CHECK (discount_percent BETWEEN 0 AND 100);
--> statement-breakpoint
ALTER TABLE documents ADD COLUMN IF NOT EXISTS discount_percent numeric(7, 4);
--> statement-breakpoint
ALTER TABLE documents DROP CONSTRAINT IF EXISTS chk_documents_discount_percent;
--> statement-breakpoint
ALTER TABLE documents ADD CONSTRAINT chk_documents_discount_percent CHECK (discount_percent BETWEEN 0 AND 100);
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN IF NOT EXISTS discount_percent numeric(7, 4);
--> statement-breakpoint
ALTER TABLE customers DROP CONSTRAINT IF EXISTS chk_customers_discount_percent;
--> statement-breakpoint
ALTER TABLE customers ADD CONSTRAINT chk_customers_discount_percent CHECK (discount_percent BETWEEN 0 AND 100);
--> statement-breakpoint
ALTER TABLE documents ADD COLUMN IF NOT EXISTS seller_personnel_id integer REFERENCES personnel(id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_documents_seller_personnel_id ON documents (seller_personnel_id) WHERE seller_personnel_id IS NOT NULL;
