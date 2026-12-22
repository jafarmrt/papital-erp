-- Second approval of an order's price (docs/rules/procurement.md «A Price Far Above the Estimate Is Approved Again»):
-- order_price_approval: of a purchase order whose price is more than 20 percent above the approved estimate of its requisition:
--   who set that price, and the prices another user approved, by whom and when. Empty on every existing document.
-- A new nullable column; no existing row is changed. Runs inside the Drizzle migrator transaction.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS order_price_approval jsonb;
