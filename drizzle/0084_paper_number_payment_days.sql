-- v12: the paper invoice number of a sales document and the payment days of a customer (docs/rules/documents.md «Paper Invoice
-- Number» and «Payment Due Day»):
-- documents.paper_number: the number printed on the paper invoice; NULL when none was written. Two documents may have one number.
-- customers.payment_days: after how many days a sales invoice of the customer is to be paid; NULL when none was agreed, as of
--   every customer recorded before, so no invoice gets a due day by this change.
-- New columns only; no existing row is changed. Runs inside the Drizzle migrator transaction.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS paper_number text;
--> statement-breakpoint
ALTER TABLE documents DROP CONSTRAINT IF EXISTS chk_documents_paper_number;
--> statement-breakpoint
ALTER TABLE documents ADD CONSTRAINT chk_documents_paper_number CHECK (btrim(paper_number) <> '');
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN IF NOT EXISTS payment_days integer;
--> statement-breakpoint
ALTER TABLE customers DROP CONSTRAINT IF EXISTS chk_customers_payment_days;
--> statement-breakpoint
ALTER TABLE customers ADD CONSTRAINT chk_customers_payment_days CHECK (payment_days BETWEEN 0 AND 365);
