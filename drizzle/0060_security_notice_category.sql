-- The notification category security (an admin's sign-in from a new device, a locked account, a changed role or permission,
-- for the system admins): the category check of user_notification_preferences takes the new value.
-- A wider check; no existing row is changed. Runs inside the Drizzle migrator transaction.
ALTER TABLE user_notification_preferences DROP CONSTRAINT IF EXISTS chk_user_notification_preferences_category;
--> statement-breakpoint
ALTER TABLE user_notification_preferences ADD CONSTRAINT chk_user_notification_preferences_category CHECK ((category = ANY (ARRAY['workflow_task'::text, 'workflow_sla'::text, 'payslip'::text, 'mention'::text, 'daily_log_review'::text, 'crm_followup'::text, 'crm_won'::text, 'event_rule'::text, 'workshop'::text, 'settings_change'::text, 'site_order'::text, 'site_buyer'::text, 'site_inquiry'::text, 'site_sms'::text, 'site_message'::text, 'site_review'::text, 'security'::text])));
