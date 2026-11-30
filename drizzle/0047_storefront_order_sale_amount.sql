-- v12 phase 11b (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.3 item 7): the sale total of a site order, owned by package 18.
--
-- storefront_orders.sale_amount: what the sales live when the order was placed took off its items' base prices, in
-- whole rials. items_amount stays what the items cost the buyer (now after the sales), so the payable rule of 0021
-- (payable = items - discount + shipping) is unchanged and the items before the sales are items_amount + sale_amount.
-- On the proforma each sale is the line's own discount (the unit price is the base price), as a code's share is.
-- A new column, 0 on every existing order (none was placed with a sale). Runs inside the Drizzle migrator transaction.
ALTER TABLE storefront_orders ADD COLUMN IF NOT EXISTS sale_amount numeric(18, 4) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE storefront_orders DROP CONSTRAINT IF EXISTS chk_storefront_orders_sale_amount;
--> statement-breakpoint
ALTER TABLE storefront_orders ADD CONSTRAINT chk_storefront_orders_sale_amount
  CHECK (sale_amount >= 0 AND sale_amount = trunc(sale_amount));
