import { pgTable, text, serial, integer, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { mediaAssets } from './media';
import { storefrontPages } from './storefrontPages';

/**
 * v12 phase 10e (migration 0035, package 18, start plan V12_SITE_NEXT_START_PLAN.md §7.2): the shop's own words for a
 * collection of the site, found by the collection's name on the items: an introduction, an image of the media library
 * and an optional link to a page of «صفحه‌های سایت». One row a name; a row is never removed (emptied, it shows nothing).
 */
export const storefrontCollections = pgTable('storefront_collections', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  intro: text('intro').notNull().default(''),
  imageAssetId: integer('image_asset_id').references(() => mediaAssets.id),
  imageAlt: text('image_alt').notNull().default(''),
  morePageId: integer('more_page_id').references(() => storefrontPages.id),
  // site design piece 15 (migration 0052): the head of the page, a phone's crop of the image, «عکس میان محصولات» and
  // «بخش‌های زیر محصولات» (a «بستهٔ بخش‌ها»)
  headerStyle: text('header_style').notNull().default('large'),
  mobileImageAssetId: integer('mobile_image_asset_id').references(() => mediaAssets.id),
  gridImageAssetId: integer('grid_image_asset_id').references(() => mediaAssets.id),
  gridImageAlt: text('grid_image_alt').notNull().default(''),
  gridCaption: text('grid_caption').notNull().default(''),
  partsPageId: integer('parts_page_id').references(() => storefrontPages.id),
  // collections piece 12-3 (migration 0055): «نمایش در سایت» (0 = the site never names the collection) and «ترتیب نمایش»
  // in the site's lists of collections (1 before 2, then those at 0 by name)
  showOnSite: integer('show_on_site').notNull().default(1),
  sortOrder: integer('sort_order').notNull().default(0),
  version: integer('version').notNull().default(1),
  createdBy: text('created_by').notNull().default(''),
  updatedBy: text('updated_by').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  uq_storefront_collections_name: uniqueIndex('uq_storefront_collections_name').on(table.name),
  idx_storefront_collections_image_asset_id: index('idx_storefront_collections_image_asset_id').on(table.imageAssetId).where(sql`${table.imageAssetId} IS NOT NULL`),
  idx_storefront_collections_more_page_id: index('idx_storefront_collections_more_page_id').on(table.morePageId).where(sql`${table.morePageId} IS NOT NULL`),
  idx_storefront_collections_mobile_image_asset_id: index('idx_storefront_collections_mobile_image_asset_id').on(table.mobileImageAssetId).where(sql`${table.mobileImageAssetId} IS NOT NULL`),
  idx_storefront_collections_grid_image_asset_id: index('idx_storefront_collections_grid_image_asset_id').on(table.gridImageAssetId).where(sql`${table.gridImageAssetId} IS NOT NULL`),
  idx_storefront_collections_parts_page_id: index('idx_storefront_collections_parts_page_id').on(table.partsPageId).where(sql`${table.partsPageId} IS NOT NULL`),
}));
