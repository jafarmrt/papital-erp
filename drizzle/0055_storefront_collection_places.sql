-- Collections piece 12-3 (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12.3): where a collection stands on the site, owned by
-- package 18, each written in «کالکشن‌های سایت»:
-- show_on_site: «نمایش در سایت», 1 (the default) or 0. A collection at 0 is never named to a visitor: no list, no page,
--   no link and no name on a product. Its products stay on the site, and the sales, «صفحه‌های ویژه» and buyer groups of
--   the name go on as before.
-- sort_order: «ترتیب نمایش» in the site's lists of collections (the footer, «دسته‌ها», «کالکشن‌ها» of the home page,
--   «کالکشن‌های دیگر»): 1 before 2 and so on, then the collections at 0 (the default, «بی ترتیب») by name; 0 for all keeps
--   the order by name the site had.
-- New columns with defaults: no existing row changes and every one passes the new checks. Runs inside the Drizzle
-- migrator transaction.
ALTER TABLE storefront_collections ADD COLUMN IF NOT EXISTS show_on_site integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE storefront_collections ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE storefront_collections DROP CONSTRAINT IF EXISTS chk_storefront_collections_show_on_site;
--> statement-breakpoint
ALTER TABLE storefront_collections ADD CONSTRAINT chk_storefront_collections_show_on_site CHECK (show_on_site IN (0, 1));
--> statement-breakpoint
ALTER TABLE storefront_collections DROP CONSTRAINT IF EXISTS chk_storefront_collections_sort_order;
--> statement-breakpoint
ALTER TABLE storefront_collections ADD CONSTRAINT chk_storefront_collections_sort_order CHECK (sort_order BETWEEN 0 AND 9999);
