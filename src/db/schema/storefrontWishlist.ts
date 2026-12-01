import { pgTable, serial, integer, varchar, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { items } from './inventory';
import { storefrontBuyerAccounts } from './storefront';

/**
 * v12 phase 12c (migration 0049, package 18, start plan V12_SITE_NEXT_START_PLAN.md §9.4): «علاقه‌مندی‌ها», the products
 * a buyer account keeps on the site. One row per product an account keeps; removing one is a soft delete, and each
 * product is once among an account's live rows only (a product kept again is a new row).
 */
export const storefrontWishlistItems = pgTable('storefront_wishlist_items', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => storefrontBuyerAccounts.id),
  itemId: integer('item_id').notNull().references(() => items.id),
  /** The name the site showed when the product was kept: a product gone from the site stays in the list as this */
  productName: varchar('product_name', { length: 200 }).notNull(),
  /** And its address then: a product gone from the site is named (and taken off) by this one */
  productSlug: varchar('product_slug', { length: 120 }).notNull(),
  isDeleted: integer('is_deleted').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  version: integer('version').notNull().default(1),
}, (table) => ({
  uq_storefront_wishlist_items_live: uniqueIndex('uq_storefront_wishlist_items_live').on(table.accountId, table.itemId).where(sql`${table.isDeleted} = 0`),
  idx_storefront_wishlist_items_account: index('idx_storefront_wishlist_items_account').on(table.accountId),
  idx_storefront_wishlist_items_item: index('idx_storefront_wishlist_items_item').on(table.itemId),
}));
