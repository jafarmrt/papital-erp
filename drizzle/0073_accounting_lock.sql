-- The lock date of the accounts (docs/rules/accounting.md «Lock Date of the Accounts»): one row; up to its day nothing is
-- recorded, except by a holder of a permission of its own who writes why. It starts empty, so nothing is locked.
-- A document of a locked day that is voided later stays in the reports of its own day and is taken back on the day of the
-- void (`documents.void_counted_on`, with the lines it had then in `document_items.void_counted` and its sales channel in
-- `documents.void_counted_online`). A new table and three new columns; no existing row is read or changed. Runs inside the
-- Drizzle migrator transaction.
CREATE TABLE IF NOT EXISTS accounting_lock (
  id integer PRIMARY KEY DEFAULT 1,
  lock_date text,
  reason text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  updated_by_id integer REFERENCES users(id),
  updated_by_name text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_accounting_lock_single CHECK (id = 1),
  CONSTRAINT chk_accounting_lock_lock_date_datefmt CHECK (lock_date IS NULL OR erp_date_text_ok(lock_date, 'iso'::text))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_accounting_lock_updated_by_id ON accounting_lock (updated_by_id) WHERE updated_by_id IS NOT NULL;
--> statement-breakpoint
INSERT INTO accounting_lock (id) VALUES (1) ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE documents ADD COLUMN IF NOT EXISTS void_counted_on text;
--> statement-breakpoint
ALTER TABLE documents DROP CONSTRAINT IF EXISTS chk_documents_void_counted_on;
--> statement-breakpoint
ALTER TABLE documents ADD CONSTRAINT chk_documents_void_counted_on
  CHECK (void_counted_on IS NULL OR (is_deleted = 1 AND erp_date_text_ok(void_counted_on, 'iso'::text)));
--> statement-breakpoint
ALTER TABLE documents ADD COLUMN IF NOT EXISTS void_counted_online integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE documents DROP CONSTRAINT IF EXISTS chk_documents_void_counted_online;
--> statement-breakpoint
ALTER TABLE documents ADD CONSTRAINT chk_documents_void_counted_online CHECK (void_counted_online IN (0, 1));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_documents_void_counted_on ON documents (void_counted_on) WHERE void_counted_on IS NOT NULL;
--> statement-breakpoint
ALTER TABLE document_items ADD COLUMN IF NOT EXISTS void_counted integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE document_items DROP CONSTRAINT IF EXISTS chk_document_items_void_counted;
--> statement-breakpoint
ALTER TABLE document_items ADD CONSTRAINT chk_document_items_void_counted CHECK (void_counted IN (0, 1));
