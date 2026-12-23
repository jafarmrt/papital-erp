-- The lock date of the accounts (docs/rules/accounting.md «Lock Date of the Accounts»): one row; up to its day nothing is
-- recorded, except by a holder of a permission of its own who writes why. It starts empty, so nothing is locked.
-- New table; no existing row is read or changed. Runs inside the Drizzle migrator transaction.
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
