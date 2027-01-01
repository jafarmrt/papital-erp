import { sql } from 'drizzle-orm';
import { check, integer, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { recordVersion } from './recordVersion.js';

/**
 * v12: the part of the business an expense was for (workshop, office, sales, …), beside the account that says what kind of
 * expense it is. An expense row of a voucher names at most one (`journal_voucher_items.cost_center_id`); a row with none is
 * «عمومی» in the report. A centre is never deleted: one that is no longer used is made inactive and keeps its past rows.
 */
export const costCenters = pgTable('cost_centers', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: integer('is_active').notNull().default(1),
  version: recordVersion(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  chk_name: check('chk_cost_centers_name', sql`btrim(${table.name}) <> ''`),
  chk_is_active: check('chk_cost_centers_is_active_flag', sql`${table.isActive} IN (0, 1)`),
  uq_name: uniqueIndex('uq_cost_centers_name').on(table.name),
}));
