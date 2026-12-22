-- v12 currency package, piece 3 (docs/rules/treasury.md «Rial Money on a Foreign Balance»), owned by package 4.
--
-- treasury_transactions.settlement_currency / settlement_rate / settlement_amount: a rial receipt or payment that settles
-- a foreign balance of a customer or supplier. The bank row stays in rials (amount, currency); these say which currency it
-- settles, at how many rials for one unit, and how many units that is (its parts on documents are in that currency).
-- All three together or none; null on every other row, and no old row is changed here.
-- New columns, null on every row, so every row passes the new check. Runs inside the Drizzle migrator transaction.
ALTER TABLE treasury_transactions ADD COLUMN IF NOT EXISTS settlement_currency text;
--> statement-breakpoint
ALTER TABLE treasury_transactions ADD COLUMN IF NOT EXISTS settlement_rate numeric(18, 4);
--> statement-breakpoint
ALTER TABLE treasury_transactions ADD COLUMN IF NOT EXISTS settlement_amount numeric(18, 4);
--> statement-breakpoint
ALTER TABLE treasury_transactions DROP CONSTRAINT IF EXISTS chk_treasury_transactions_settlement;
--> statement-breakpoint
ALTER TABLE treasury_transactions ADD CONSTRAINT chk_treasury_transactions_settlement CHECK (
  (settlement_currency IS NULL AND settlement_rate IS NULL AND settlement_amount IS NULL)
  OR (settlement_currency IS NOT NULL AND settlement_rate IS NOT NULL AND settlement_amount IS NOT NULL
      AND settlement_currency <> 'IRR' AND settlement_rate > 0 AND settlement_amount > 0)
);
