-- v12 phase 12e (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.6): «نظر خریداران», owned by package 18.
--
-- storefront_reviews: one review of a buyer account of an item it received: `order_id` is the delivered order of the
-- account that held the item when the review was written. `stars` 1 to 5, `body` up to 1000 characters ('' = stars
-- alone). `display_name` is the only name the site shows: the first word of the account's name when the review was
-- written or last edited (the owner's decision of 2026-12-01). `status` 'pending' («تازه») until a colleague accepts or
-- rejects it (`decided_by`, `decided_at`); an edit by the buyer takes it back to 'pending' and drops the decision and
-- «پاسخ پاپیتال» (`reply`, `replied_by`, `replied_at`), which answered the words before. Colleagues never change
-- `stars` or `body`. `product_name` and `product_slug` are what the site showed when the review was written: one whose
-- product left the site is listed to the buyer by them. `written_at`: when the buyer wrote or last edited it.
-- `buyer_hidden` 1: written by an account's earlier holder (the account was taken over by the owner of its phone), so the
-- buyer's own list leaves it out and the item takes no second review of the account; the site and the ERP still show it as it was.
-- `is_deleted` 1: removed by the buyer (soft); a removed review never comes back, and writing again is a new review.
-- The partial unique index keeps one live review per account and item.
-- The notification category site_review (a buyer wrote or edited a review, for the holders of site_reviews.view): the
-- category check of user_notification_preferences takes the new value.
-- A new table and a wider check; no existing row is changed. Runs inside the Drizzle migrator transaction.
CREATE TABLE IF NOT EXISTS storefront_reviews (
  id serial PRIMARY KEY,
  account_id integer NOT NULL REFERENCES storefront_buyer_accounts(id),
  item_id integer NOT NULL REFERENCES items(id),
  order_id integer NOT NULL REFERENCES storefront_orders(id),
  product_name text NOT NULL,
  product_slug text NOT NULL,
  stars integer NOT NULL,
  body text NOT NULL DEFAULT '',
  display_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  reply text NOT NULL DEFAULT '',
  replied_by text NOT NULL DEFAULT '',
  replied_at timestamptz,
  decided_by text NOT NULL DEFAULT '',
  decided_at timestamptz,
  buyer_hidden integer NOT NULL DEFAULT 0,
  is_deleted integer NOT NULL DEFAULT 0,
  written_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT chk_storefront_reviews_stars CHECK (stars BETWEEN 1 AND 5),
  CONSTRAINT chk_storefront_reviews_body_len CHECK (length(body) <= 1000),
  CONSTRAINT chk_storefront_reviews_reply_len CHECK (length(reply) <= 1000),
  CONSTRAINT chk_storefront_reviews_display_name CHECK (length(display_name) BETWEEN 1 AND 40),
  CONSTRAINT chk_storefront_reviews_product_name CHECK (length(product_name) BETWEEN 1 AND 200),
  CONSTRAINT chk_storefront_reviews_product_slug CHECK (length(product_slug) BETWEEN 1 AND 200),
  CONSTRAINT chk_storefront_reviews_status CHECK (status IN ('pending', 'accepted', 'rejected')),
  CONSTRAINT chk_storefront_reviews_buyer_hidden CHECK (buyer_hidden IN (0, 1)),
  CONSTRAINT chk_storefront_reviews_is_deleted_flag CHECK (is_deleted IN (0, 1)),
  CONSTRAINT chk_storefront_reviews_version CHECK (version >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_storefront_reviews_account_item ON storefront_reviews (account_id, item_id) WHERE is_deleted = 0 AND buyer_hidden = 0;
--> statement-breakpoint
-- each foreign key leads a whole index of its own (TD-614); the item's also serves the product's list and its summary
CREATE INDEX IF NOT EXISTS idx_storefront_reviews_account ON storefront_reviews (account_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_reviews_item ON storefront_reviews (item_id, status, written_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_reviews_order ON storefront_reviews (order_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_reviews_status ON storefront_reviews (status, written_at DESC);
--> statement-breakpoint
ALTER TABLE user_notification_preferences DROP CONSTRAINT IF EXISTS chk_user_notification_preferences_category;
--> statement-breakpoint
ALTER TABLE user_notification_preferences ADD CONSTRAINT chk_user_notification_preferences_category CHECK ((category = ANY (ARRAY['workflow_task'::text, 'workflow_sla'::text, 'payslip'::text, 'mention'::text, 'daily_log_review'::text, 'crm_followup'::text, 'crm_won'::text, 'event_rule'::text, 'workshop'::text, 'settings_change'::text, 'site_order'::text, 'site_buyer'::text, 'site_inquiry'::text, 'site_sms'::text, 'site_message'::text, 'site_review'::text])));
