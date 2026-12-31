-- A second unit for an item (docs/rules/inventory.md «Second Unit of an Item»): its name and how many of it one main unit
-- holds, both optional. A document line keeps the quantity, the unit and the ratio it was written with; `quantity` and
-- `unit_price` stay in the main unit, and the price gets more decimals, so that quantity × price gives back the amount that
-- was written; a later correction of the price keeps as many. No stored number changes. Runs inside the Drizzle migrator transaction.
ALTER TABLE items ADD COLUMN IF NOT EXISTS second_unit text;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN IF NOT EXISTS second_unit_ratio numeric(24, 12);
--> statement-breakpoint
ALTER TABLE items DROP CONSTRAINT IF EXISTS chk_items_second_unit;
--> statement-breakpoint
ALTER TABLE items ADD CONSTRAINT chk_items_second_unit CHECK (
  (second_unit IS NULL AND second_unit_ratio IS NULL) OR (second_unit IS NOT NULL AND btrim(second_unit) <> '' AND second_unit_ratio IS NOT NULL AND second_unit_ratio > 0)
);
--> statement-breakpoint
ALTER TABLE document_items ALTER COLUMN unit_price TYPE numeric(24, 10);
--> statement-breakpoint
ALTER TABLE purchase_correction_lines ALTER COLUMN old_unit_price TYPE numeric(24, 10), ALTER COLUMN new_unit_price TYPE numeric(24, 10);
--> statement-breakpoint
ALTER TABLE document_items ADD COLUMN IF NOT EXISTS entered_quantity numeric(18, 4);
--> statement-breakpoint
ALTER TABLE document_items ADD COLUMN IF NOT EXISTS entered_unit text;
--> statement-breakpoint
ALTER TABLE document_items ADD COLUMN IF NOT EXISTS entered_ratio numeric(24, 12);
--> statement-breakpoint
ALTER TABLE document_items DROP CONSTRAINT IF EXISTS chk_document_items_entered_unit;
--> statement-breakpoint
ALTER TABLE document_items ADD CONSTRAINT chk_document_items_entered_unit CHECK (
  (entered_unit IS NULL AND entered_quantity IS NULL AND entered_ratio IS NULL)
  OR (entered_unit IS NOT NULL AND btrim(entered_unit) <> '' AND entered_quantity IS NOT NULL AND entered_quantity >= 0 AND entered_ratio IS NOT NULL AND entered_ratio > 0)
);
