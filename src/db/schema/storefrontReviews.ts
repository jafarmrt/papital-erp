import { pgTable, serial, integer, text, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { items } from './inventory';
import { storefrontBuyerAccounts, storefrontOrders } from './storefront';

/**
 * v12 phase 12e (migration 0054, package 18, start plan V12_SITE_NEXT_START_PLAN.md §9.6): «نظر خریداران». One review
 * of a buyer account of an item a delivered order of it held; on the site only once a colleague accepted it.
 */
export const storefrontReviews = pgTable('storefront_reviews', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => storefrontBuyerAccounts.id),
  itemId: integer('item_id').notNull().references(() => items.id),
  /** the delivered order of the account that held the item when the review was written */
  orderId: integer('order_id').notNull().references(() => storefrontOrders.id),
  /** what the site showed when the review was written (one whose product left the site is listed by these) */
  productName: text('product_name').notNull(),
  productSlug: text('product_slug').notNull(),
  stars: integer('stars').notNull(),
  body: text('body').notNull().default(''),
  /** the buyer's first name when the review was written or last edited: the only name the site shows */
  displayName: text('display_name').notNull(),
  /** pending | accepted | rejected */
  status: text('status').notNull().default('pending'),
  /** «پاسخ پاپیتال», '' when none */
  reply: text('reply').notNull().default(''),
  repliedBy: text('replied_by').notNull().default(''),
  repliedAt: timestamp('replied_at', { withTimezone: true, mode: 'string' }),
  decidedBy: text('decided_by').notNull().default(''),
  decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'string' }),
  /** 1: written by an earlier holder of the account (taken over by its phone's owner); left out of the buyer's own list */
  buyerHidden: integer('buyer_hidden').notNull().default(0),
  isDeleted: integer('is_deleted').notNull().default(0),
  /** when the buyer wrote or last edited it */
  writtenAt: timestamp('written_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  version: integer('version').notNull().default(1),
}, (table) => ({
  uq_storefront_reviews_account_item: uniqueIndex('uq_storefront_reviews_account_item').on(table.accountId, table.itemId).where(sql`${table.isDeleted} = 0 AND ${table.buyerHidden} = 0`),
  idx_storefront_reviews_account: index('idx_storefront_reviews_account').on(table.accountId),
  idx_storefront_reviews_item: index('idx_storefront_reviews_item').on(table.itemId, table.status, table.writtenAt.desc()),
  idx_storefront_reviews_order: index('idx_storefront_reviews_order').on(table.orderId),
  idx_storefront_reviews_status: index('idx_storefront_reviews_status').on(table.status, table.writtenAt.desc()),
}));
