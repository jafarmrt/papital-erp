-- Goods that go back to their supplier are a document type of their own, `purchase_return` (docs/rules/inventory.md
-- «Return of Goods to a Supplier»). Only the check of the known document types gets one more; no row is read into another
-- form or changed. As before it is validated only where the stored rows already keep to it (the health check lists the
-- others). Runs inside the Drizzle migrator transaction.
ALTER TABLE documents DROP CONSTRAINT IF EXISTS chk_documents_type;
--> statement-breakpoint
ALTER TABLE documents ADD CONSTRAINT chk_documents_type CHECK (
  COALESCE(is_deleted, 0) = 1
  OR type IN ('receipt', 'purchase', 'production_receipt', 'return', 'invoice', 'proforma', 'remittance', 'waste', 'audit', 'transfer', 'purchase_return')
) NOT VALID;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM documents
     WHERE NOT (COALESCE(is_deleted, 0) = 1
       OR type IN ('receipt', 'purchase', 'production_receipt', 'return', 'invoice', 'proforma', 'remittance', 'waste', 'audit', 'transfer', 'purchase_return'))
  ) THEN
    ALTER TABLE documents VALIDATE CONSTRAINT chk_documents_type;
  END IF;
END $$;
