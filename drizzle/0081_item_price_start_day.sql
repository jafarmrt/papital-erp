-- Sale prices by their start day (docs/rules/items-pricing.md «Sale Price by Its Start Day»):
-- item_prices becomes the timeline of each price list of an item. The price in force on a day is the live row of the list with
--   the latest effective_from not after that day (the last recorded one when two start on one day).
-- effective_from: the day the price starts, an ISO day. An existing price starts on the day it was recorded (Tehran).
-- is_removal: 1 = from this day the list has no price (price 0); the price of a list was removed that day.
-- reason: why the price was recorded, optional.
-- closed_as: why a row left the timeline (is_deleted = 1): another price for the same day, a corrected start day, or withdrawn.
-- Before, a new price deleted the one before it. So that a past day finds its price again, such an earlier price returns to the
--   timeline (is_deleted 1 -> 0) when it was the price of at least one whole day, and a price that was removed with nothing in its
--   place gets a removal row on that day. The current price of no list changes. updated_at is left as it was (its trigger is off
--   while this runs), so the moment an earlier price was replaced can still be read from its row.
-- Runs inside the Drizzle migrator transaction.
ALTER TABLE item_prices ADD COLUMN IF NOT EXISTS effective_from text;
--> statement-breakpoint
ALTER TABLE item_prices ADD COLUMN IF NOT EXISTS is_removal integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE item_prices ADD COLUMN IF NOT EXISTS reason text;
--> statement-breakpoint
ALTER TABLE item_prices ADD COLUMN IF NOT EXISTS closed_as text;
--> statement-breakpoint
CREATE TEMP TABLE erp_item_price_timeline ON COMMIT DROP AS
-- the characters JavaScript's trim() and \s cover; the \s of PostgreSQL leaves some of them out
WITH spaces AS (
  SELECT E' \t\n\r\f\x0B' || chr(160) || chr(5760) || string_agg(chr(c), '') || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) AS ws
    FROM generate_series(8192, 8202) c
), days AS (
  -- a row with no is_deleted was never read as a live price
  SELECT id, item_id, COALESCE(is_deleted, 1) AS is_deleted,
         -- the key the app compares the titles of price lists with (getStrategyCanonicalKey)
         lower(btrim(regexp_replace(translate(
           COALESCE(NULLIF(regexp_replace(btrim(title, ws), '^((قیمت|Price)( - |-|: | )[' || ws || ']*)+', ''), ''), btrim(title, ws)),
           'يكةۀ', 'یکهه'), '[' || ws || chr(8204) || chr(8203) || chr(8206) || chr(8207) || '_-]+', ' ', 'g'))) AS list_key,
         to_char(LEAST(COALESCE(created_at, updated_at, now()), now()) AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD') AS from_day,
         to_char(LEAST(GREATEST(COALESCE(updated_at, created_at, now()), COALESCE(created_at, updated_at, now())), now()) AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD') AS end_day
    FROM item_prices, spaces
), lists AS (
  SELECT d.*, max(id) FILTER (WHERE is_deleted = 0) OVER (PARTITION BY item_id, list_key) AS current_id
    FROM days d
), chain AS (
  SELECT l.*,
         min(from_day) OVER (PARTITION BY item_id, list_key ORDER BY id ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING) AS next_from,
         max(from_day) FILTER (WHERE id = current_id) OVER (PARTITION BY item_id, list_key) AS current_from
    FROM lists l
   -- a row recorded after the current price and deleted was never in its place
   WHERE current_id IS NULL OR id <= current_id
), judged AS (
  SELECT c.*,
         c.is_deleted = 1 AND c.end_day > c.from_day AND c.from_day < COALESCE(c.next_from, '9999-12-31')
           AND c.from_day < COALESCE(c.current_from, '9999-12-31') AS restored
    FROM chain c
), held AS (
  SELECT j.*,
         min(from_day) FILTER (WHERE restored OR is_deleted = 0) OVER (PARTITION BY item_id, list_key ORDER BY id) AS first_day
    FROM judged j
)
SELECT d.id,
       -- the current price stays current also when the list has other live rows
       CASE WHEN d.is_deleted = 0 THEN LEAST(d.from_day, j.current_from) ELSE d.from_day END AS from_day,
       COALESCE(j.restored, false) AS restored,
       COALESCE(j.is_deleted = 1 AND NOT j.restored AND j.next_from = j.from_day, false) AS replaced_same_day,
       CASE WHEN j.is_deleted = 1 AND j.end_day < COALESCE(j.next_from, '9999-12-31') AND j.end_day < COALESCE(j.current_from, '9999-12-31')
              AND j.first_day < j.end_day
            THEN j.end_day END AS removed_on
  FROM days d LEFT JOIN held j ON j.id = d.id;
--> statement-breakpoint
ALTER TABLE item_prices DISABLE TRIGGER trg_item_prices_updated_at;
--> statement-breakpoint
SELECT erp_update_with_unvalidated_checks('item_prices', $sql$
  UPDATE item_prices p
     SET effective_from = t.from_day,
         is_deleted = CASE WHEN t.restored THEN 0 ELSE p.is_deleted END,
         closed_as = CASE WHEN t.replaced_same_day THEN 'replaced' END
    FROM erp_item_price_timeline t
   WHERE t.id = p.id
$sql$);
--> statement-breakpoint
ALTER TABLE item_prices ENABLE TRIGGER trg_item_prices_updated_at;
--> statement-breakpoint
INSERT INTO item_prices (item_id, title, price, currency, created_at, updated_at, is_deleted, effective_from, is_removal)
SELECT p.item_id, p.title, 0, p.currency, p.updated_at, p.updated_at, 0, t.removed_on, 1
  FROM erp_item_price_timeline t JOIN item_prices p ON p.id = t.id
  JOIN items i ON i.id = p.item_id -- an old database may hold prices of an item that no longer exists
 WHERE t.removed_on IS NOT NULL
 ORDER BY p.id;
--> statement-breakpoint
DROP TABLE pg_temp.erp_item_price_timeline;
--> statement-breakpoint
ALTER TABLE item_prices ALTER COLUMN effective_from SET NOT NULL;
--> statement-breakpoint
ALTER TABLE item_prices ALTER COLUMN effective_from SET DEFAULT to_char(now() AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD');
--> statement-breakpoint
ALTER TABLE item_prices ADD CONSTRAINT chk_item_prices_effective_from_datefmt CHECK (effective_from <> '' AND erp_date_text_ok(effective_from, 'iso'::text));
--> statement-breakpoint
ALTER TABLE item_prices ADD CONSTRAINT chk_item_prices_is_removal_flag CHECK (is_removal IN (0, 1));
--> statement-breakpoint
ALTER TABLE item_prices ADD CONSTRAINT chk_item_prices_closed_as CHECK (closed_as IN ('replaced', 'corrected', 'withdrawn'));
