import { pgTable, text, serial, integer, timestamp, jsonb, index } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { mediaAssets } from './media';
import type { SiteLink } from '../../lib/storefront/storefrontSiteLinks';

/**
 * v12 phase 10g (migration 0043, package 18, start plan V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ز»): a notice the shop
 * writes for its site: a «نوار اعلان» (`bar`, one line above every page) or a «پاپ‌آپ» (`popup`, a small window).
 * `body` is the bar's line or the pop-up's text; `title`, `imageAssetId`, `discountCode`, `scope` and `delaySeconds`
 * belong to a pop-up. `startsOn` / `endsOn` are text days (`YYYY-MM-DD`, Tehran, both inclusive; null = open). A notice
 * is on the site only while `enabled` is 1 and today is inside its days. Removing a notice is a soft delete.
 */
export const storefrontNotices = pgTable('storefront_notices', {
  id: serial('id').primaryKey(),
  kind: text('kind').$type<'bar' | 'popup'>().notNull(),
  title: text('title').notNull().default(''),
  body: text('body').notNull().default(''),
  color: text('color').$type<'brand' | 'dark' | 'cream'>().notNull().default('brand'),
  link: jsonb('link').$type<SiteLink>(),
  linkLabel: text('link_label').notNull().default(''),
  imageAssetId: integer('image_asset_id').references(() => mediaAssets.id),
  discountCode: text('discount_code').notNull().default(''),
  scope: text('scope').$type<'all' | 'home'>().notNull().default('all'),
  delaySeconds: integer('delay_seconds').notNull().default(8),
  startsOn: text('starts_on'),
  endsOn: text('ends_on'),
  /** site design piece 10 (migration 0050): a bar with a last day may count down to its end; 0/1 */
  countdown: integer('countdown').notNull().default(0),
  enabled: integer('enabled').notNull().default(0),
  version: integer('version').notNull().default(1),
  isDeleted: integer('is_deleted').notNull().default(0),
  createdBy: text('created_by').notNull().default(''),
  updatedBy: text('updated_by').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  idx_storefront_notices_on_site: index('idx_storefront_notices_on_site').on(table.kind, table.id).where(sql`${table.isDeleted} = 0 AND ${table.enabled} = 1`),
  idx_storefront_notices_image_asset_id: index('idx_storefront_notices_image_asset_id').on(table.imageAssetId).where(sql`${table.imageAssetId} IS NOT NULL`),
}));
