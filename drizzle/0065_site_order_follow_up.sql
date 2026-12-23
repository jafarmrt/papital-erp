-- Follow-up of site orders whose money and state are out of step (docs/rules/treasury.md «Site Orders: Late Payments, Refunds and
-- Unanswered Receipts»), owned by package 18.
--
-- 1. storefront_orders.receipt_reminded_at: when the colleagues were reminded of a receipt that waits; an order whose receipt
--    stays unanswered after that ends by itself, with the new cancel reason 'unanswered'.
-- 2. storefront_payment_receipts.review_note: why a receipt with a warning (a repeated reference, a time before the order) was taken.
--    Two indexes: the receipts with the same reference, and the waiting ones.
-- 3. storefront_order_refunds: the money of a cancelled order that arrived and goes back to its buyer, one row per order, open until
--    it is paid back (its treasury payment) or closed with a reason. Never deleted.
-- New nullable or defaulted columns and a new, empty table; no existing row is changed. Runs inside the Drizzle migrator transaction.
ALTER TABLE storefront_orders ADD COLUMN IF NOT EXISTS receipt_reminded_at timestamptz;
--> statement-breakpoint
ALTER TABLE storefront_orders DROP CONSTRAINT IF EXISTS chk_storefront_orders_cancel_reason;
--> statement-breakpoint
ALTER TABLE storefront_orders ADD CONSTRAINT chk_storefront_orders_cancel_reason CHECK (
  (status = 'cancelled' AND cancel_reason IN ('expired', 'staff', 'unanswered')) OR (status <> 'cancelled' AND cancel_reason = '')
);
--> statement-breakpoint
ALTER TABLE storefront_payment_receipts ADD COLUMN IF NOT EXISTS review_note text NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_payment_receipts_reference ON storefront_payment_receipts (reference);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_payment_receipts_pending ON storefront_payment_receipts (order_id, created_at) WHERE status = 'pending';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS storefront_order_refunds (
  id serial PRIMARY KEY,
  order_id integer NOT NULL REFERENCES storefront_orders(id),
  amount numeric(18, 4) NOT NULL,
  status text NOT NULL DEFAULT 'open',
  due_at timestamptz NOT NULL,
  reminded_at timestamptz,
  treasury_transaction_id integer REFERENCES treasury_transactions(id),
  note text NOT NULL DEFAULT '',
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_by text NOT NULL DEFAULT '',
  closed_at timestamptz,
  CONSTRAINT chk_storefront_order_refunds_amount CHECK (amount > 0),
  CONSTRAINT chk_storefront_order_refunds_state CHECK (
    (status = 'open' AND closed_at IS NULL AND treasury_transaction_id IS NULL)
    OR (status = 'paid' AND closed_at IS NOT NULL AND treasury_transaction_id IS NOT NULL)
    OR (status = 'closed' AND closed_at IS NOT NULL AND treasury_transaction_id IS NULL AND length(note) > 0)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_storefront_order_refunds_order_id ON storefront_order_refunds (order_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_order_refunds_open_due ON storefront_order_refunds (due_at) WHERE status = 'open';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_storefront_order_refunds_treasury_transaction_id ON storefront_order_refunds (treasury_transaction_id) WHERE treasury_transaction_id IS NOT NULL;
