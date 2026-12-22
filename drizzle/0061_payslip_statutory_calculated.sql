-- Insurance and payroll tax on the month's total (docs/rules/payroll.md «Insurance and Tax on the Month's Total»):
-- statutory_calculated: the insurance and tax the calculation gave the payslip at its issue or last draft edit, beside the
--   amounts it holds, null for a part it did not calculate. They differ only when somebody changed an amount with a reason; the
--   other payslips of the month then count the calculated amount, so none of them makes up for the change. Empty on every
--   existing payslip.
-- A new nullable column; no existing row is changed. Runs inside the Drizzle migrator transaction.
ALTER TABLE piecework_payrolls ADD COLUMN IF NOT EXISTS statutory_calculated jsonb;
