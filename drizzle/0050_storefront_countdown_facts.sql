-- Site design piece 10 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.6): a countdown and news cards for a campaign
-- page, and a countdown for the notice bar, owned by package 18.
--
-- storefront_campaigns.countdown: «شمارش معکوس تا پایان», a 0/1 flag, off by default. While on, the page's top and its home
-- banner count down to the end of the page's last day (or of its sale's, while that sale is on); the rules ask for one
-- of the two before it can be switched on.
-- storefront_campaigns.facts: up to three «کارت خبر» ({ icon, title, text }), a JSON array, empty by default.
-- storefront_notices.countdown: the bar counts down to the end of its last day; only a bar with a last day takes it.
-- New columns with defaults and new CHECKs that every existing row keeps: no page or notice changes. Runs inside the
-- Drizzle migrator transaction.
ALTER TABLE storefront_campaigns ADD COLUMN IF NOT EXISTS countdown integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE storefront_campaigns ADD COLUMN IF NOT EXISTS facts jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE storefront_campaigns DROP CONSTRAINT IF EXISTS chk_storefront_campaigns_countdown_flag;
--> statement-breakpoint
ALTER TABLE storefront_campaigns ADD CONSTRAINT chk_storefront_campaigns_countdown_flag CHECK (countdown IN (0, 1));
--> statement-breakpoint
ALTER TABLE storefront_campaigns DROP CONSTRAINT IF EXISTS chk_storefront_campaigns_countdown_end;
--> statement-breakpoint
ALTER TABLE storefront_campaigns ADD CONSTRAINT chk_storefront_campaigns_countdown_end CHECK (countdown = 0 OR ends_at IS NOT NULL OR sale_id IS NOT NULL);
--> statement-breakpoint
ALTER TABLE storefront_campaigns DROP CONSTRAINT IF EXISTS chk_storefront_campaigns_facts;
--> statement-breakpoint
ALTER TABLE storefront_campaigns ADD CONSTRAINT chk_storefront_campaigns_facts CHECK (jsonb_typeof(facts) = 'array' AND jsonb_array_length(facts) <= 3);
--> statement-breakpoint
ALTER TABLE storefront_notices ADD COLUMN IF NOT EXISTS countdown integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE storefront_notices DROP CONSTRAINT IF EXISTS chk_storefront_notices_countdown_flag;
--> statement-breakpoint
ALTER TABLE storefront_notices ADD CONSTRAINT chk_storefront_notices_countdown_flag CHECK (countdown IN (0, 1));
--> statement-breakpoint
ALTER TABLE storefront_notices DROP CONSTRAINT IF EXISTS chk_storefront_notices_countdown_bar;
--> statement-breakpoint
ALTER TABLE storefront_notices ADD CONSTRAINT chk_storefront_notices_countdown_bar CHECK (countdown = 0 OR (kind = 'bar' AND ends_on IS NOT NULL));
