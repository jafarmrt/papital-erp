-- The second sign-in step of a user (docs/rules/security.md «Second Sign-in Step»): one row per user who has set it up, with the key
-- of the authenticator app encrypted by ERP_SECRETS_KEY. A new, empty table: the step is off for every account until its user
-- turns it on. No existing row is changed. Runs inside the Drizzle migrator transaction.
CREATE TABLE IF NOT EXISTS user_second_steps (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret text NOT NULL DEFAULT '',
  enabled_at timestamptz,
  last_used_step integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_user_second_steps_secret CHECK (enabled_at IS NULL OR secret <> '')
);
