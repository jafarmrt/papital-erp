-- The reminder of a cheque about to fall due: its notification category in the check of user_notification_preferences, and
-- one reminder per user, kind and cheque in the bell.
-- A wider check and a new partial index; no existing row is changed. Runs inside the Drizzle migrator transaction.
ALTER TABLE user_notification_preferences DROP CONSTRAINT IF EXISTS chk_user_notification_preferences_category;
--> statement-breakpoint
ALTER TABLE user_notification_preferences ADD CONSTRAINT chk_user_notification_preferences_category CHECK ((category = ANY (ARRAY['workflow_task'::text, 'workflow_sla'::text, 'workflow_rejected'::text, 'payslip'::text, 'mention'::text, 'daily_log_review'::text, 'crm_followup'::text, 'crm_won'::text, 'event_rule'::text, 'workshop'::text, 'settings_change'::text, 'cheque_due'::text, 'site_order'::text, 'site_buyer'::text, 'site_inquiry'::text, 'site_sms'::text, 'site_message'::text, 'site_review'::text, 'security'::text])));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_cheque_reminder ON notifications USING btree (user_id, type, link) WHERE (type = ANY (ARRAY['cheque_due_soon'::text, 'cheque_due'::text]));
