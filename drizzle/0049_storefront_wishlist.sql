-- v12 phase 12c (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.4): «علاقه‌مندی‌ها», the products a buyer account keeps on
-- the site to come back to, owned by package 18.
--
-- storefront_wishlist_items: one row per product an account keeps (`item_id`, an item of the ERP; the site names it by its
-- address), with the name and the address the site showed when it was kept (`product_name`, `product_slug`: a product
-- that leaves the site stays in the list as these, never as a name or an address the ERP gives the item later). At most WISHLIST_MAX live rows an account
-- (`storefrontWishlistContracts.ts`). Removing one is a soft delete; the
-- partial unique index keeps each product once among an account's live rows only, so a product kept again after it was
-- removed is a new row and the removed one stays as it was (docs/rules/DEBT_LESSONS.md). An account reads and changes
-- only its own rows; no screen of the ERP shows an account's list, only how many accounts keep each product (the audit
-- rows and the data export name the account's number, as every other buyer record does).
-- A new table; no existing row is changed. Runs inside the Drizzle migrator transaction.
CREATE TABLE IF NOT EXISTS storefront_wishlist_items (
  id serial PRIMARY KEY,
  account_id integer NOT NULL REFERENCES storefront_buyer_accounts(id),
  item_id integer NOT NULL REFERENCES items(id),
  product_name varchar(200) NOT NULL,
  product_slug varchar(120) NOT NULL,
  is_deleted integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT chk_storefront_wishlist_items_is_deleted_flag CHECK (is_deleted IN (0, 1)),
  CONSTRAINT chk_storefront_wishlist_items_version CHECK (version >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_storefront_wishlist_items_live ON storefront_wishlist_items (account_id, item_id) WHERE is_deleted = 0;
--> statement-breakpoint
-- each foreign key leads a whole index of its own (TD-614: a parent's lookup and delete check never scan the table)
CREATE INDEX IF NOT EXISTS idx_storefront_wishlist_items_account ON storefront_wishlist_items (account_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_wishlist_items_item ON storefront_wishlist_items (item_id);
