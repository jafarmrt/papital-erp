-- v12 currency package, piece 1 (docs/rules/treasury.md «Opening Rate of a Foreign Account»), owned by package 4.
--
-- bank_accounts.opening_exchange_rate: «نرخ روز آغاز», rials for one unit of a foreign account's currency on its start
-- date. The opening voucher of the initial balance and every later change of that balance carry it. Null = not recorded:
-- a rial account never has one, and a foreign account saved before this column shows it empty until the user types it in
-- the account's edit form (no old row or voucher is changed here).
-- A new column, null on every row, so every row passes the new check. Runs inside the Drizzle migrator transaction.
ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS opening_exchange_rate numeric(18, 4);
--> statement-breakpoint
ALTER TABLE bank_accounts DROP CONSTRAINT IF EXISTS chk_bank_accounts_opening_exchange_rate;
--> statement-breakpoint
ALTER TABLE bank_accounts ADD CONSTRAINT chk_bank_accounts_opening_exchange_rate
  CHECK (opening_exchange_rate IS NULL OR opening_exchange_rate > 0);
