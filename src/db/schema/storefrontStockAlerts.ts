import { pgTable, serial, integer, text, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { items } from './inventory';
import { storefrontBuyerAccounts } from './storefront';
import { storefrontSmsMessages } from './storefrontSms';

/**
 * v12 phase 12d (migration 0051, package 18, start plan V12_SITE_NEXT_START_PLAN.md §9.5): «موجود شد خبرم کن». One row
 * per request of a buyer account to hear once when an out-of-stock item is back; an email request is its own small queue.
 */
export const storefrontStockAlerts = pgTable('storefront_stock_alerts', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').notNull().references(() => storefrontBuyerAccounts.id),
  itemId: integer('item_id').notNull().references(() => items.id),
  /** what the site showed when the buyer asked (a product that leaves the site is listed by these) */
  productName: text('product_name').notNull(),
  productSlug: text('product_slug').notNull(),
  /** waiting | queued | sent | failed | cancelled | expired */
  status: text('status').notNull().default('waiting'),
  /** '' while waiting; 'sms' or 'email' once the product is back */
  channel: text('channel').notNull().default(''),
  smsMessageId: integer('sms_message_id').references(() => storefrontSmsMessages.id),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  error: text('error').notNull().default(''),
  /** the email a message went to, hidden in part (`maskedEmail`); '' for a text (its row has the phone) */
  sentTo: text('sent_to').notNull().default(''),
  /** 1: made by an earlier holder of the account (taken over by its phone's owner); left out of the buyer's own list */
  buyerHidden: integer('buyer_hidden').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  notifiedAt: timestamp('notified_at', { withTimezone: true, mode: 'string' }),
  version: integer('version').notNull().default(1),
}, (table) => ({
  uq_storefront_stock_alerts_waiting: uniqueIndex('uq_storefront_stock_alerts_waiting').on(table.accountId, table.itemId).where(sql`${table.status} = 'waiting'`),
  idx_storefront_stock_alerts_account: index('idx_storefront_stock_alerts_account').on(table.accountId),
  idx_storefront_stock_alerts_item: index('idx_storefront_stock_alerts_item').on(table.itemId),
  idx_storefront_stock_alerts_sms: index('idx_storefront_stock_alerts_sms').on(table.smsMessageId),
  idx_storefront_stock_alerts_status: index('idx_storefront_stock_alerts_status').on(table.status, table.nextAttemptAt),
}));
