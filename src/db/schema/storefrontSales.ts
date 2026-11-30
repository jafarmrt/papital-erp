import { pgTable, text, serial, integer, timestamp, index } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * v12 phase 11a (migration 0046, package 18, start plan V12_SITE_NEXT_START_PLAN.md §8.2): «حراج‌ها», the timed sales of
 * the site. A sale takes `percent` off the base price of the items of its scope (`items`: `itemIds`; `category`;
 * `collection`; `all`), for guests and retail accounts and the buyer groups of `groupIds`, from `startsOn` to the end of
 * `endsOn` (text days `YYYY-MM-DD`, Tehran, both inclusive). It lowers a price only while `isActive` is 1 and today is
 * inside its days. Removing a sale is a soft delete.
 */
export const storefrontSales = pgTable('storefront_sales', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  percent: integer('percent').notNull(),
  scope: text('scope').$type<'items' | 'category' | 'collection' | 'all'>().notNull(),
  itemIds: integer('item_ids').array().notNull().default(sql`'{}'::integer[]`),
  category: text('category').notNull().default(''),
  collection: text('collection').notNull().default(''),
  /** the buyer groups whose buyers get it too (groups are only soft-deleted, so an id stays that group's) */
  groupIds: integer('group_ids').array().notNull().default(sql`'{}'::integer[]`),
  startsOn: text('starts_on').notNull(),
  endsOn: text('ends_on').notNull(),
  isActive: integer('is_active').notNull().default(0),
  version: integer('version').notNull().default(1),
  isDeleted: integer('is_deleted').notNull().default(0),
  createdBy: text('created_by').notNull().default(''),
  updatedBy: text('updated_by').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  idx_storefront_sales_live: index('idx_storefront_sales_live').on(table.endsOn).where(sql`${table.isDeleted} = 0 AND ${table.isActive} = 1`),
  idx_storefront_sales_list: index('idx_storefront_sales_list').on(table.isDeleted, table.id.desc()),
}));
