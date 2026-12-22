-- Payslip duties and edit control (docs/rules/payroll.md «Payroll Status»; AGENTS.md §2.7):
-- version: a payslip is read and written by the accountant, the approver and the payer, so it carries its record version
--   like every edited record. An edit, an approval and a return to draft send the version they read; a stale one is 409
--   OCC_CONFLICT. Every existing payslip starts at 1.
-- amounts_edited_by_id: the user whose draft edit last changed an amount of the payslip, read by the duty rule beside
--   created_by_id and approved_by_id. Empty on every existing payslip.
-- New columns, their index and check; no existing row is changed. Runs inside the Drizzle migrator transaction.
ALTER TABLE piecework_payrolls ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE piecework_payrolls ADD CONSTRAINT chk_piecework_payrolls_version CHECK (version >= 1);
--> statement-breakpoint
ALTER TABLE piecework_payrolls ADD COLUMN IF NOT EXISTS amounts_edited_by_id integer REFERENCES users(id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_piecework_payrolls_amounts_edited_by_id ON piecework_payrolls (amounts_edited_by_id) WHERE amounts_edited_by_id IS NOT NULL;
