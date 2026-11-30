-- v12 phase 11a (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.2): «حراج‌ها», the timed sales of the site, owned by package 18.
--
-- storefront_sales: one row per sale. A sale takes a whole `percent` (1 to 90) off the base price of the items of its
-- scope: the chosen `item_ids` (`items`), one `category`, one `collection`, or every item on the site (`all`). It reaches
-- guests and retail accounts, and the buyers of the groups in `group_ids`. `starts_on` / `ends_on` are the days (Tehran,
-- both inclusive) it is for; both are required, since a price cut with no end is the item's «قیمت پیش از تخفیف». A sale
-- lowers a price only while `is_active` is 1 and today is inside its days; a new sale starts off. Removing a sale is a
-- soft delete.
-- A new table; no existing row is changed, and no price on the site or in an order changes until the shop makes a sale
-- and turns it on (and, until phase 11b, not even then). Runs inside the Drizzle migrator transaction.
CREATE TABLE IF NOT EXISTS storefront_sales (
  id serial PRIMARY KEY,
  title text NOT NULL,
  percent integer NOT NULL,
  scope text NOT NULL,
  item_ids integer[] NOT NULL DEFAULT '{}'::integer[],
  category text NOT NULL DEFAULT '',
  collection text NOT NULL DEFAULT '',
  group_ids integer[] NOT NULL DEFAULT '{}'::integer[],
  starts_on text NOT NULL,
  ends_on text NOT NULL,
  is_active integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  is_deleted integer NOT NULL DEFAULT 0,
  created_by text NOT NULL DEFAULT '',
  updated_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_storefront_sales_title CHECK (length(title) >= 1 AND length(title) <= 120 AND title !~ '[[:cntrl:]]'),
  CONSTRAINT chk_storefront_sales_percent CHECK (percent >= 1 AND percent <= 90),
  CONSTRAINT chk_storefront_sales_scope CHECK (scope IN ('items', 'category', 'collection', 'all')),
  -- only the field of its scope is filled
  CONSTRAINT chk_storefront_sales_scope_shape CHECK (
    (scope = 'items' AND cardinality(item_ids) BETWEEN 1 AND 200 AND category = '' AND collection = '')
    OR (scope = 'category' AND cardinality(item_ids) = 0 AND length(category) BETWEEN 1 AND 120 AND collection = '')
    OR (scope = 'collection' AND cardinality(item_ids) = 0 AND category = '' AND length(collection) BETWEEN 1 AND 120)
    OR (scope = 'all' AND cardinality(item_ids) = 0 AND category = '' AND collection = '')
  ),
  CONSTRAINT chk_storefront_sales_item_ids CHECK (array_position(item_ids, NULL) IS NULL),
  CONSTRAINT chk_storefront_sales_group_ids CHECK (cardinality(group_ids) <= 100 AND array_position(group_ids, NULL) IS NULL),
  CONSTRAINT chk_storefront_sales_days CHECK (
    starts_on ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND ends_on ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND starts_on <= ends_on
  ),
  CONSTRAINT chk_storefront_sales_is_active_flag CHECK (is_active IN (0, 1)),
  CONSTRAINT chk_storefront_sales_is_deleted_flag CHECK (is_deleted IN (0, 1)),
  -- a removed sale never lowers a price
  CONSTRAINT chk_storefront_sales_active_live CHECK (is_active = 0 OR is_deleted = 0),
  CONSTRAINT chk_storefront_sales_version CHECK (version >= 1)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_sales_live ON storefront_sales (ends_on) WHERE is_deleted = 0 AND is_active = 1;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_sales_list ON storefront_sales (is_deleted, id DESC);
