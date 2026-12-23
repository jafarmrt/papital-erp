-- What a purchase costs beside its price, such as freight (docs/rules/inventory.md «Correction of a Purchase Price»): a record
-- of its own beside the price corrections, owed to its own party. `kind` tells the two apart, `basis` says how the cost was
-- spread over the lines, and `cancels_id` names the cost that a record takes back.
-- New columns; the corrections recorded so far are price corrections. Runs inside the Drizzle migrator transaction.
ALTER TABLE purchase_corrections ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'price';
--> statement-breakpoint
ALTER TABLE purchase_corrections ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE purchase_corrections ADD COLUMN IF NOT EXISTS basis text;
--> statement-breakpoint
ALTER TABLE purchase_corrections ADD COLUMN IF NOT EXISTS cancels_id integer REFERENCES purchase_corrections(id);
--> statement-breakpoint
ALTER TABLE purchase_corrections DROP CONSTRAINT IF EXISTS chk_purchase_corrections_kind;
--> statement-breakpoint
ALTER TABLE purchase_corrections ADD CONSTRAINT chk_purchase_corrections_kind CHECK (
  (kind = 'price' AND title = '' AND basis IS NULL AND cancels_id IS NULL)
  OR (kind = 'cost' AND btrim(title) <> '' AND basis IS NOT NULL AND basis IN ('value', 'quantity') AND party_id IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_corrections_cancels ON purchase_corrections (cancels_id) WHERE cancels_id IS NOT NULL;
