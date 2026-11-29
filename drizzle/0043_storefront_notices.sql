-- v12 phase 10g (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ز»): «اعلان‌های سایت», owned by package 18.
--
-- storefront_notices: one row per notice the shop writes for its site, of two kinds. A «نوار اعلان» (`bar`) is one
-- line above every page, in a colour of a fixed palette, with an optional link. A «پاپ‌آپ» (`popup`) is a small window
-- with a title, a few lines, an image of the library and either one button (a link) or a discount code to show, on
-- every page or only the home page, some seconds after the page opens. `link` is a link as «فهرست‌های سایت» keeps it
-- (kind and target), `starts_on` / `ends_on` are the days (Tehran, both inclusive, null = open) the notice is for.
-- A notice is on the site only while `enabled` is 1 and today is inside its days; a new notice starts off. Removing a
-- notice is a soft delete, which also takes it off the site.
-- A new table; no existing row is changed, and nothing on the site changes until the shop writes a notice and turns
-- it on. Runs inside the Drizzle migrator transaction.
CREATE TABLE IF NOT EXISTS storefront_notices (
  id serial PRIMARY KEY,
  kind text NOT NULL,
  title text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  color text NOT NULL DEFAULT 'brand',
  link jsonb,
  link_label text NOT NULL DEFAULT '',
  image_asset_id integer REFERENCES media_assets(id),
  discount_code text NOT NULL DEFAULT '',
  scope text NOT NULL DEFAULT 'all',
  delay_seconds integer NOT NULL DEFAULT 8,
  starts_on text,
  ends_on text,
  enabled integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  is_deleted integer NOT NULL DEFAULT 0,
  created_by text NOT NULL DEFAULT '',
  updated_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_storefront_notices_kind CHECK (kind IN ('bar', 'popup')),
  CONSTRAINT chk_storefront_notices_title CHECK (length(title) <= 80 AND title !~ '[[:cntrl:]]'),
  -- a bar is one line of at most 120 letters; a pop-up's text may have line breaks
  CONSTRAINT chk_storefront_notices_body CHECK (
    (kind = 'bar' AND length(body) <= 120 AND body !~ '[[:cntrl:]]')
    OR (kind = 'popup' AND length(body) <= 400 AND replace(body, E'\n', '') !~ '[[:cntrl:]]')
  ),
  CONSTRAINT chk_storefront_notices_color CHECK (color IN ('brand', 'dark', 'cream')),
  CONSTRAINT chk_storefront_notices_link CHECK (link IS NULL OR jsonb_typeof(link) = 'object'),
  CONSTRAINT chk_storefront_notices_link_label CHECK (length(link_label) <= 40 AND link_label !~ '[[:cntrl:]]'),
  CONSTRAINT chk_storefront_notices_discount_code CHECK (length(discount_code) <= 40 AND discount_code !~ '[[:cntrl:]]'),
  CONSTRAINT chk_storefront_notices_scope CHECK (scope IN ('all', 'home')),
  CONSTRAINT chk_storefront_notices_delay CHECK (delay_seconds >= 5 AND delay_seconds <= 120),
  CONSTRAINT chk_storefront_notices_days CHECK (
    (starts_on IS NULL OR starts_on ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') AND (ends_on IS NULL OR ends_on ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    AND (starts_on IS NULL OR ends_on IS NULL OR starts_on <= ends_on)
  ),
  -- what belongs to a pop-up alone is empty on a bar, and a pop-up has a button or a code, never both
  CONSTRAINT chk_storefront_notices_bar_shape CHECK (kind <> 'bar' OR (title = '' AND image_asset_id IS NULL AND discount_code = '' AND scope = 'all')),
  CONSTRAINT chk_storefront_notices_one_action CHECK (discount_code = '' OR (link IS NULL AND link_label = '')),
  CONSTRAINT chk_storefront_notices_enabled_flag CHECK (enabled IN (0, 1)),
  CONSTRAINT chk_storefront_notices_is_deleted_flag CHECK (is_deleted IN (0, 1)),
  -- a notice with nothing to read is never on the site, and neither is a removed one
  CONSTRAINT chk_storefront_notices_enabled_live CHECK (enabled = 0 OR (is_deleted = 0 AND length(body) >= 1 AND (kind = 'bar' OR length(title) >= 1))),
  CONSTRAINT chk_storefront_notices_version CHECK (version >= 1)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_notices_on_site ON storefront_notices (kind, id) WHERE is_deleted = 0 AND enabled = 1;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_notices_image_asset_id ON storefront_notices (image_asset_id) WHERE image_asset_id IS NOT NULL;
