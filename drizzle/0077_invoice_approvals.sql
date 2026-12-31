-- v12 request 23: a final sales invoice whose price is not sure yet, waiting for the approval of the invoice itself.
--
-- One row per time an invoice was marked «منتظر تأیید»: why, who and when, and who approved it and when. A row without an
-- approval is the open mark, at most one per invoice; the voucher of a marked invoice is not approved. The rows stay as the
-- history of the invoice. New table only; no existing row is read or changed, so an invoice of before has no mark.
-- Runs inside the Drizzle migrator transaction.

CREATE TABLE IF NOT EXISTS invoice_approvals (
  id serial PRIMARY KEY,
  document_id integer NOT NULL REFERENCES documents(id),
  reason text NOT NULL DEFAULT '',
  marked_by_id integer REFERENCES users(id),
  marked_by_name text NOT NULL DEFAULT '',
  marked_at timestamptz NOT NULL DEFAULT now(),
  approved_by_id integer REFERENCES users(id),
  approved_by_name text NOT NULL DEFAULT '',
  approved_at timestamptz,
  approval_note text NOT NULL DEFAULT '',
  CONSTRAINT chk_invoice_approvals_open CHECK (approved_at IS NOT NULL OR (approved_by_id IS NULL AND approved_by_name = '' AND approval_note = ''))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_approvals_open ON invoice_approvals (document_id) WHERE approved_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_invoice_approvals_document ON invoice_approvals (document_id, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_invoice_approvals_marked_by_id ON invoice_approvals (marked_by_id) WHERE marked_by_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_invoice_approvals_approved_by_id ON invoice_approvals (approved_by_id) WHERE approved_by_id IS NOT NULL;
