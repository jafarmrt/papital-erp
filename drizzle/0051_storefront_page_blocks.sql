-- Site design piece 11, part 2 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7): «بستهٔ بخش‌ها», owned by package 18.
--
-- storefront_pages takes a fifth kind, 'block': sections written with the same builder and published the same way, but
-- with no address on the site; a campaign page («صفحهٔ ویژه») draws the published sections of the block it names. A block
-- is removed softly, as a page the shop made, so the CHECK that keeps every other row from removal names it too.
-- storefront_campaigns.parts_page_id: the block whose sections the page draws, or null (the service takes only a live block).
-- storefront_campaigns.parts_first: 0/1, the sections above the page's list of products (0: below it).
-- storefront_campaigns.list_title: the title of the page's list of products, '' for the site's own words.
-- Migrations 0029, 0032 and 0036 are not edited (AGENTS.md §2.11): each CHECK is replaced with every value it had and the
-- new one. New columns with defaults: no existing row changes and every one keeps passing. Runs inside the Drizzle
-- migrator transaction.
ALTER TABLE storefront_pages DROP CONSTRAINT IF EXISTS chk_storefront_pages_kind;
--> statement-breakpoint
ALTER TABLE storefront_pages ADD CONSTRAINT chk_storefront_pages_kind CHECK (kind IN ('base', 'custom', 'fixed', 'home', 'block'));
--> statement-breakpoint
ALTER TABLE storefront_pages DROP CONSTRAINT IF EXISTS chk_storefront_pages_base_kept;
--> statement-breakpoint
ALTER TABLE storefront_pages ADD CONSTRAINT chk_storefront_pages_base_kept CHECK (kind IN ('custom', 'block') OR is_deleted = 0);
--> statement-breakpoint
ALTER TABLE storefront_campaigns ADD COLUMN IF NOT EXISTS parts_page_id integer REFERENCES storefront_pages(id);
--> statement-breakpoint
ALTER TABLE storefront_campaigns ADD COLUMN IF NOT EXISTS parts_first integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE storefront_campaigns ADD COLUMN IF NOT EXISTS list_title text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE storefront_campaigns DROP CONSTRAINT IF EXISTS chk_storefront_campaigns_parts_first_flag;
--> statement-breakpoint
ALTER TABLE storefront_campaigns ADD CONSTRAINT chk_storefront_campaigns_parts_first_flag CHECK (parts_first IN (0, 1));
--> statement-breakpoint
ALTER TABLE storefront_campaigns DROP CONSTRAINT IF EXISTS chk_storefront_campaigns_list_title;
--> statement-breakpoint
ALTER TABLE storefront_campaigns ADD CONSTRAINT chk_storefront_campaigns_list_title CHECK (char_length(list_title) <= 80);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_campaigns_parts_page_id ON storefront_campaigns (parts_page_id) WHERE parts_page_id IS NOT NULL;
