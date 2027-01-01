-- The life of a sales proforma (docs/rules/documents.md «Proforma Validity» and «Cancelling an Open Proforma»):
-- created_by_id: the user who recorded the document, so that a seller may cancel their own open proforma and is told when its
--   validity ends. For the sales documents that are open now it is the user who started their approval; NULL on every older one.
-- valid_until: the last day a proforma holds its goods, an ISO day; NULL holds them without an end, as every proforma did
--   before, so no reservation ends by this change.
-- The notice of a proforma whose validity ended gets its category in the check of user_notification_preferences and one row per
-- user and proforma in the bell. Runs inside the Drizzle migrator transaction.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS created_by_id integer REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_documents_created_by_id ON documents USING btree (created_by_id) WHERE created_by_id IS NOT NULL;
--> statement-breakpoint
UPDATE documents d SET created_by_id = s.started_by
FROM (
  SELECT DISTINCT ON (w.entity_id) w.entity_id, w.started_by
  FROM workflow_instances w JOIN users u ON u.id = w.started_by
  WHERE w.entity_type = 'document'
  ORDER BY w.entity_id, w.id
) s
WHERE s.entity_id = d.id::text AND d.created_by_id IS NULL AND d.type IN ('invoice', 'proforma') AND d.status IN ('draft', 'proforma') AND COALESCE(d.is_deleted, 0) = 0;
--> statement-breakpoint
ALTER TABLE documents ADD COLUMN IF NOT EXISTS valid_until text;
--> statement-breakpoint
ALTER TABLE documents DROP CONSTRAINT IF EXISTS chk_documents_valid_until_datefmt;
--> statement-breakpoint
ALTER TABLE documents ADD CONSTRAINT chk_documents_valid_until_datefmt CHECK (valid_until <> '' AND erp_date_text_ok(valid_until, 'iso'::text));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_docs_valid_until ON documents USING btree (valid_until) WHERE valid_until IS NOT NULL;
--> statement-breakpoint
ALTER TABLE user_notification_preferences DROP CONSTRAINT IF EXISTS chk_user_notification_preferences_category;
--> statement-breakpoint
ALTER TABLE user_notification_preferences ADD CONSTRAINT chk_user_notification_preferences_category CHECK ((category = ANY (ARRAY['workflow_task'::text, 'workflow_sla'::text, 'workflow_rejected'::text, 'payslip'::text, 'mention'::text, 'daily_log_review'::text, 'crm_followup'::text, 'crm_won'::text, 'event_rule'::text, 'workshop'::text, 'settings_change'::text, 'cheque_due'::text, 'proforma_expired'::text, 'site_order'::text, 'site_buyer'::text, 'site_inquiry'::text, 'site_sms'::text, 'site_message'::text, 'site_review'::text, 'security'::text])));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_proforma_expired ON notifications USING btree (user_id, type, link) WHERE (type = 'proforma_expired'::text);
