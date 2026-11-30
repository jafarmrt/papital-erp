-- v12 phase 11c (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.5): a campaign page may go with a sale, owned by package 18.
--
-- storefront_campaigns.sale_id: the sale of «حراج‌ها» the page goes with, or null. While that sale is on and inside its
-- days the page's top and the home banner say its percent and last day. A new source, 'sale', takes the page's items
-- from the sale (the items it covers that are on the site); it needs a sale and, since a discount code never applies to
-- an item on sale (§8.3 item 4), carries no code. Sales are only soft-deleted, so the reference never dangles. A new
-- null column (with a partial index, as hero_asset_id has) and a wider CHECK: no existing page changes. Runs inside the Drizzle migrator transaction.
ALTER TABLE storefront_campaigns ADD COLUMN IF NOT EXISTS sale_id integer REFERENCES storefront_sales(id);
--> statement-breakpoint
ALTER TABLE storefront_campaigns DROP CONSTRAINT IF EXISTS chk_storefront_campaigns_source;
--> statement-breakpoint
ALTER TABLE storefront_campaigns ADD CONSTRAINT chk_storefront_campaigns_source CHECK (
  (source = 'collection' AND length(collection) >= 1 AND length(collection) <= 120 AND cardinality(item_ids) = 0)
  OR (source = 'products' AND collection = '' AND cardinality(item_ids) >= 1 AND cardinality(item_ids) <= 48)
  OR (source = 'sale' AND collection = '' AND cardinality(item_ids) = 0 AND sale_id IS NOT NULL AND discount_code = '')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_campaigns_sale_id ON storefront_campaigns (sale_id) WHERE sale_id IS NOT NULL;
