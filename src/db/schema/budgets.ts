import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { accounts } from './accounting';
import { users } from './auth';
import { moneyNumeric } from './moneyColumn';
import { recordVersion } from './recordVersion.js';

/**
 * v12: the monthly budget of one Jalali year. Its amounts are in `budget_amounts`; this row holds the version of the whole
 * year, so two people who write the same budget do not overwrite each other, and who saved it last. A budget is only
 * compared with the actual figures: no payment or voucher reads it.
 */
export const budgets = pgTable('budgets', {
  year: integer('year').primaryKey(),
  version: recordVersion(),
  updatedById: integer('updated_by_id').references(() => users.id),
  updatedByName: text('updated_by_name').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  chk_year: check('chk_budgets_year', sql`${table.year} BETWEEN 1300 AND 1499`),
  idx_updated_by: index('idx_budgets_updated_by_id').on(table.updatedById).where(sql`${table.updatedById} IS NOT NULL`),
}));

/** one month of one row: the sales, an expense account, or the goods bought for the stock. No amount means no budget. */
export const budgetAmounts = pgTable('budget_amounts', {
  id: serial('id').primaryKey(),
  year: integer('year').notNull().references(() => budgets.year),
  /** 1 to 12 */
  month: integer('month').notNull(),
  /** 'sales' | 'expense' | 'purchase' */
  kind: text('kind').notNull(),
  /** the subsidiary account of an expense row, none for the other two */
  accountId: integer('account_id').references(() => accounts.id),
  /** rials */
  amount: moneyNumeric('amount'),
}, (table) => ({
  chk_month: check('chk_budget_amounts_month', sql`${table.month} BETWEEN 1 AND 12`),
  chk_kind: check('chk_budget_amounts_kind', sql`${table.kind} IN ('sales', 'expense', 'purchase') AND (${table.kind} = 'expense') = (${table.accountId} IS NOT NULL)`),
  chk_amount: check('chk_budget_amounts_amount', sql`${table.amount} IS NULL OR ${table.amount} >= 0`),
  uq_expense: uniqueIndex('uq_budget_amounts_expense').on(table.year, table.accountId, table.month).where(sql`${table.accountId} IS NOT NULL`),
  uq_other: uniqueIndex('uq_budget_amounts_other').on(table.year, table.kind, table.month).where(sql`${table.accountId} IS NULL`),
  idx_year: index('idx_budget_amounts_year').on(table.year),
  idx_account: index('idx_budget_amounts_account_id').on(table.accountId).where(sql`${table.accountId} IS NOT NULL`),
}));
