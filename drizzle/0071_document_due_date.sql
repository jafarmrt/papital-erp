-- Payment due day of a document (docs/rules/documents.md «Payment Due Day»):
-- due_date: the day a sales invoice or purchase receipt is to be paid by, an ISO day; NULL when none was agreed. Every document
--   recorded before has none, so none becomes overdue by this change.
-- A new column and its index; no existing row is changed. Runs inside the Drizzle migrator transaction.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS due_date text;
--> statement-breakpoint
ALTER TABLE documents DROP CONSTRAINT IF EXISTS chk_documents_due_date_datefmt;
--> statement-breakpoint
ALTER TABLE documents ADD CONSTRAINT chk_documents_due_date_datefmt CHECK (due_date <> '' AND erp_date_text_ok(due_date, 'iso'::text));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_docs_due_date ON documents USING btree (due_date) WHERE due_date IS NOT NULL;
