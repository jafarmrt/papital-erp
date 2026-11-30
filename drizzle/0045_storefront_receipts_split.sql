-- v12 phase 10 launch pack part 6 (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.4, decision 24; site review 2.1): «چند رسید
-- برای یک سفارش»، owned by package 18.
--
-- A bank caps how much one card may send in a day, so a dear order may be paid in up to three transfers whose receipts
-- wait together and are confirmed by their sum. The index that let an order hold only one waiting receipt goes; the
-- service now keeps that number at three, under the order's row lock.
--
-- storefront_payment_receipts.transfer_kind: how the buyer paid: 'card' (card to card, with the paying card's last four
-- digits) or 'sheba' (a PAYA or SATNA transfer to the shop's Sheba number, with no card; card_last4 is then ''). Every
-- receipt made before this is a card one, so the column's default fills them, and the card digits check (0014) now holds
-- for a card receipt only. Runs inside the Drizzle migrator transaction.
DO $$ BEGIN EXECUTE format('DROP INDEX IF EXISTS %I.uq_storefront_payment_receipts_pending', current_schema()); END $$;
--> statement-breakpoint
ALTER TABLE storefront_payment_receipts ADD COLUMN IF NOT EXISTS transfer_kind text NOT NULL DEFAULT 'card';
--> statement-breakpoint
ALTER TABLE storefront_payment_receipts DROP CONSTRAINT IF EXISTS chk_storefront_payment_receipts_transfer_kind;
--> statement-breakpoint
ALTER TABLE storefront_payment_receipts ADD CONSTRAINT chk_storefront_payment_receipts_transfer_kind
  CHECK (transfer_kind IN ('card', 'sheba'));
--> statement-breakpoint
ALTER TABLE storefront_payment_receipts DROP CONSTRAINT IF EXISTS chk_storefront_payment_receipts_card_last4;
--> statement-breakpoint
ALTER TABLE storefront_payment_receipts ADD CONSTRAINT chk_storefront_payment_receipts_card_last4 CHECK (
  (transfer_kind = 'card' AND card_last4 ~ '^[0-9]{4}$') OR (transfer_kind = 'sheba' AND card_last4 = '')
);
