-- «تبدیل کالا» (docs/rules/inventory.md «Conversion of Goods»): one document takes goods out of the stock and brings the goods
-- made from them in at the same cost. A new document type, `conversion`; its lines name the part they belong to, consumed
-- (`out`) or made (`in`), and the document keeps the cost beside the goods that the made ones took. No row recorded so far is
-- changed. Runs inside the Drizzle migrator transaction.
ALTER TABLE documents DROP CONSTRAINT IF EXISTS chk_documents_type;
--> statement-breakpoint
ALTER TABLE documents ADD CONSTRAINT chk_documents_type CHECK (
  COALESCE(is_deleted, 0) = 1
  OR type IN ('receipt', 'purchase', 'production_receipt', 'return', 'invoice', 'proforma', 'remittance', 'waste', 'audit', 'transfer', 'purchase_return', 'conversion')
) NOT VALID;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM documents
     WHERE NOT (COALESCE(is_deleted, 0) = 1
       OR type IN ('receipt', 'purchase', 'production_receipt', 'return', 'invoice', 'proforma', 'remittance', 'waste', 'audit', 'transfer', 'purchase_return', 'conversion'))
  ) THEN
    ALTER TABLE documents VALIDATE CONSTRAINT chk_documents_type;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE documents ADD COLUMN IF NOT EXISTS conversion_extra_cost numeric(18, 4) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE documents DROP CONSTRAINT IF EXISTS chk_documents_conversion_extra_cost;
--> statement-breakpoint
ALTER TABLE documents ADD CONSTRAINT chk_documents_conversion_extra_cost CHECK (conversion_extra_cost >= 0 AND (conversion_extra_cost = 0 OR type = 'conversion'));
--> statement-breakpoint
ALTER TABLE document_items ADD COLUMN IF NOT EXISTS conversion_side text;
--> statement-breakpoint
ALTER TABLE document_items DROP CONSTRAINT IF EXISTS chk_document_items_conversion_side;
--> statement-breakpoint
ALTER TABLE document_items ADD CONSTRAINT chk_document_items_conversion_side CHECK (conversion_side IS NULL OR conversion_side IN ('out', 'in'));
