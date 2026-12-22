-- The last user who changed what a purchase requisition asks for (docs/rules/procurement.md «The Last Editor Does Not Approve»):
-- content_edited_by_id: set when an edit changes the rows, their estimate or the project. An approval step that leaves the
--   initiator out also leaves this user out. Empty on every existing requisition: nobody is left out of an open one.
-- A new nullable column; no existing row is changed. Runs inside the Drizzle migrator transaction.
ALTER TABLE purchase_requisitions ADD COLUMN IF NOT EXISTS content_edited_by_id integer REFERENCES users(id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_purchase_requisitions_content_edited_by_id ON purchase_requisitions (content_edited_by_id) WHERE content_edited_by_id IS NOT NULL;
