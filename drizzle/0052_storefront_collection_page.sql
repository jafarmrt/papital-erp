-- Site design piece 15 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.11): the collection's own page, owned by package 18.
--
-- storefront_collections takes the parts of the page's new look, each written in «کالکشن‌های سایت»:
-- header_style: 'large' («سربرگ بزرگ عکس‌دار», the default, so a collection that already has an image gets the new head)
--   or 'small' («سربرگ ساده», the head it had before). Without an image the site draws the simple head either way.
-- mobile_image_asset_id: «عکس سربرگ برای گوشی», an upright crop of the image for a phone (null = the image itself).
-- grid_image_asset_id, grid_image_alt, grid_caption: «عکس میان محصولات», one wide image after the fourth card.
-- parts_page_id: «بخش‌های زیر محصولات», a «بستهٔ بخش‌ها» of «صفحه‌های سایت» (kind 'block') drawn under the list; the
--   service takes only a live block, and a block a collection names is not removed.
-- New columns with defaults or nulls: no existing row changes and every one passes the new checks. Each reference gets an
-- index that leads with it (TD-614). Runs inside the Drizzle migrator transaction.
ALTER TABLE storefront_collections ADD COLUMN IF NOT EXISTS header_style text NOT NULL DEFAULT 'large';
--> statement-breakpoint
ALTER TABLE storefront_collections ADD COLUMN IF NOT EXISTS mobile_image_asset_id integer REFERENCES media_assets(id);
--> statement-breakpoint
ALTER TABLE storefront_collections ADD COLUMN IF NOT EXISTS grid_image_asset_id integer REFERENCES media_assets(id);
--> statement-breakpoint
ALTER TABLE storefront_collections ADD COLUMN IF NOT EXISTS grid_image_alt text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE storefront_collections ADD COLUMN IF NOT EXISTS grid_caption text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE storefront_collections ADD COLUMN IF NOT EXISTS parts_page_id integer REFERENCES storefront_pages(id);
--> statement-breakpoint
ALTER TABLE storefront_collections DROP CONSTRAINT IF EXISTS chk_storefront_collections_header_style;
--> statement-breakpoint
ALTER TABLE storefront_collections ADD CONSTRAINT chk_storefront_collections_header_style CHECK (header_style IN ('large', 'small'));
--> statement-breakpoint
ALTER TABLE storefront_collections DROP CONSTRAINT IF EXISTS chk_storefront_collections_grid_caption;
--> statement-breakpoint
ALTER TABLE storefront_collections ADD CONSTRAINT chk_storefront_collections_grid_caption CHECK (char_length(grid_caption) <= 80 AND grid_caption !~ '[[:cntrl:]]');
--> statement-breakpoint
ALTER TABLE storefront_collections DROP CONSTRAINT IF EXISTS chk_storefront_collections_grid_image_alt;
--> statement-breakpoint
ALTER TABLE storefront_collections ADD CONSTRAINT chk_storefront_collections_grid_image_alt CHECK (char_length(grid_image_alt) <= 120 AND grid_image_alt !~ '[[:cntrl:]]');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_collections_mobile_image_asset_id ON storefront_collections (mobile_image_asset_id) WHERE mobile_image_asset_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_collections_grid_image_asset_id ON storefront_collections (grid_image_asset_id) WHERE grid_image_asset_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_collections_parts_page_id ON storefront_collections (parts_page_id) WHERE parts_page_id IS NOT NULL;
