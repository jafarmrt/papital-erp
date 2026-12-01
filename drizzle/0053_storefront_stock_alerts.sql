-- v12 phase 12d (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.5): «موجود شد خبرم کن», owned by package 18.
--
-- storefront_stock_alerts: one row per request of a buyer account to hear once when an item that is out of stock on the
-- site is back. `waiting` until the shop's check finds it back on the site with stock; then one message goes, by text
-- (`channel` 'sms': the row is `sent` once its text is in storefront_sms_messages, `sms_message_id`, whose own status
-- tells what the provider did) or by email (`channel` 'email': this row is its own small queue, `queued`, tried again
-- after a failure, then `sent` or `failed` with the reason). `cancelled` by
-- the buyer, `expired` after STOCK_ALERT_WAIT_DAYS. Once answered a request is never changed back, with one exception:
-- a queued email whose product is out of stock again before it is sent waits again (`waiting`, `channel` ''), unless the
-- buyer asked for it anew meanwhile. `buyer_hidden` 1: the row was made by an account's earlier holder (the account was
-- taken over by the owner of its phone), so the buyer's own list leaves it out; the ERP's log still shows it.
-- `product_name` and `product_slug` are what the site showed when the buyer asked: a product that leaves the site is
-- listed by them, never by what the ERP calls the item later. `sent_to` is the email a message went to, hidden in part
-- (as the ERP's log shows it); never the whole address.
-- The partial unique index keeps one waiting request per account and item; the others stay as they were.
-- The same migration lets storefront_sms_messages hold the new kind 'stock_back' («موجود شدن کالا»).
-- A new table and a wider CHECK; no existing row is changed. Runs inside the Drizzle migrator transaction.
CREATE TABLE IF NOT EXISTS storefront_stock_alerts (
  id serial PRIMARY KEY,
  account_id integer NOT NULL REFERENCES storefront_buyer_accounts(id),
  item_id integer NOT NULL REFERENCES items(id),
  product_name text NOT NULL,
  product_slug text NOT NULL,
  status text NOT NULL DEFAULT 'waiting',
  channel text NOT NULL DEFAULT '',
  sms_message_id integer REFERENCES storefront_sms_messages(id),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  error text NOT NULL DEFAULT '',
  sent_to text NOT NULL DEFAULT '',
  buyer_hidden integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  notified_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT chk_storefront_stock_alerts_product_name CHECK (length(product_name) BETWEEN 1 AND 200),
  CONSTRAINT chk_storefront_stock_alerts_product_slug CHECK (length(product_slug) BETWEEN 1 AND 200),
  CONSTRAINT chk_storefront_stock_alerts_status CHECK (status IN ('waiting', 'queued', 'sent', 'failed', 'cancelled', 'expired')),
  CONSTRAINT chk_storefront_stock_alerts_channel CHECK (channel IN ('', 'sms', 'email')),
  CONSTRAINT chk_storefront_stock_alerts_channel_set CHECK (status IN ('waiting', 'cancelled', 'expired') OR channel <> ''),
  CONSTRAINT chk_storefront_stock_alerts_attempts CHECK (attempts >= 0),
  CONSTRAINT chk_storefront_stock_alerts_error_len CHECK (length(error) <= 300),
  CONSTRAINT chk_storefront_stock_alerts_sent_to_len CHECK (length(sent_to) <= 120),
  CONSTRAINT chk_storefront_stock_alerts_buyer_hidden CHECK (buyer_hidden IN (0, 1)),
  CONSTRAINT chk_storefront_stock_alerts_version CHECK (version >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_storefront_stock_alerts_waiting ON storefront_stock_alerts (account_id, item_id) WHERE status = 'waiting';
--> statement-breakpoint
-- each foreign key leads a whole index of its own (TD-614)
CREATE INDEX IF NOT EXISTS idx_storefront_stock_alerts_account ON storefront_stock_alerts (account_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_stock_alerts_item ON storefront_stock_alerts (item_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_stock_alerts_sms ON storefront_stock_alerts (sms_message_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_stock_alerts_status ON storefront_stock_alerts (status, next_attempt_at);
--> statement-breakpoint
ALTER TABLE storefront_sms_messages DROP CONSTRAINT IF EXISTS chk_storefront_sms_messages_kind;
--> statement-breakpoint
ALTER TABLE storefront_sms_messages ADD CONSTRAINT chk_storefront_sms_messages_kind CHECK (kind IN ('otp', 'order_placed', 'receipt_rejected', 'order_paid', 'order_shipped', 'order_delivered', 'order_cancelled', 'stock_back'));
