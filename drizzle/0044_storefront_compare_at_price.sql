-- v12 phase 10h (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ح», decision 21): «قیمت پیش از تخفیف», owned by package 18.
--
-- storefront_products.compare_at_price: the price an item was sold at before, in whole rials, that the site shows
-- struck through beside its price with a «٪» label. It is shown only: the price a buyer pays stays the item's price in
-- the retail list of the settings, and no order, quote or invoice reads it. The site shows it only while it is above
-- that price; null = none. A new column, null on every row, so nothing on the site changes until the shop sets one.
-- Runs inside the Drizzle migrator transaction.
ALTER TABLE storefront_products ADD COLUMN IF NOT EXISTS compare_at_price numeric(18, 4);
--> statement-breakpoint
ALTER TABLE storefront_products DROP CONSTRAINT IF EXISTS chk_storefront_products_compare_at_price;
--> statement-breakpoint
ALTER TABLE storefront_products ADD CONSTRAINT chk_storefront_products_compare_at_price
  CHECK (compare_at_price IS NULL OR (compare_at_price > 0 AND compare_at_price = trunc(compare_at_price)));
