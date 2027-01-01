import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { mediaAssets, storefrontProducts } from '../../db/schema.js';
import { fin, type DecimalValue } from '../../lib/financialDecimal.js';
import { discountPercentOf } from '../../lib/storefront/storefrontCompareAt.js';
import { serverTimestampToUtcIso, zonedDayStartUtc } from '../../lib/serverTimestamp.js';
import { getDisplayTimezone } from '../../lib/businessClock.js';
import { ItemPricingService } from '../items/itemPricing.service.js';
import { pricesInForce } from '../items/itemPriceTimeline.js';
import type { StorefrontImage } from '../../lib/storefront/storefrontContracts.js';

/**
 * v11 phase 8.1 (package 18): what the admin list and the Storefront API read of an item besides its card: its rial price in
 * one price list and its images. A price counts only in rials, whole and above zero (the site has no other currency); any
 * other price is «no price», so the item is not offered rather than offered at a wrong amount.
 */
const ID_CHUNK = 5000;

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += ID_CHUNK) out.push(list.slice(i, i + ID_CHUNK));
  return out;
}

/** The whole rial amount of a stored price, or null */
export function sitePrice(price: unknown, currency: string | null | undefined): string | null {
  if (String(currency || 'IRR').trim().toUpperCase() !== 'IRR') return null;
  const raw = String(price ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) return null;
  const value = fin(raw);
  if (!value.isPositive() || !value.equals(value.round(0))) return null;
  return value.round(0).toString();
}

/** What the site shows of an item's «قیمت پیش از تخفیف»: the price before (whole rials) and its «٪», or neither */
export interface CompareAt {
  compareAtPrice: string | null;
  discountPercent: number | null;
}

export const NO_COMPARE_AT: CompareAt = { compareAtPrice: null, discountPercent: null };

/** The stored price before (a `moneyNumeric`, or null) against the price the site sells at; shown only while it is above it */
export function compareAtOf(stored: DecimalValue, retailPrice: string | null): CompareAt {
  if (stored === null || stored === undefined || retailPrice === null) return NO_COMPARE_AT;
  const before = sitePrice(fin(stored).toString(), 'IRR');
  const percent = before === null ? null : discountPercentOf(before, retailPrice);
  return before !== null && percent !== null ? { compareAtPrice: before, discountPercent: percent } : NO_COMPARE_AT;
}

/** Each item's price in a configured list ('' list = no prices) */
export async function pricesOf(executor: DbExecutor, itemIds: number[], priceList: string): Promise<Map<number, string>> {
  const prices = new Map<number, string>();
  if (!priceList || itemIds.length === 0) return prices;
  for (const part of chunks([...new Set(itemIds)])) {
    const rows = await pricesInForce(executor, part);
    for (const p of ItemPricingService.filterActivePrices(rows, [priceList])) {
      const value = sitePrice(p.price, p.currency);
      if (value !== null) prices.set(Number(p.itemId), value);
    }
  }
  return prices;
}

/**
 * The live images of each item that have a light version: the cover first, then the library order. `coverOnly` keeps one
 * image per item: the cover, or (v12 phase 7) the first image in the library order when the item has no cover mark, so a
 * product with photos never shows as «without a featured image»; `forCards` (site design piece 7) keeps the first two,
 * the card's cover and the photo shown over it.
 */
export async function imagesOf(executor: DbExecutor, itemIds: number[], options: { coverOnly?: boolean; forCards?: boolean } = {}): Promise<Map<number, StorefrontImage[]>> {
  const most = options.coverOnly ? 1 : options.forCards ? 2 : Infinity;
  const images = new Map<number, StorefrontImage[]>();
  if (itemIds.length === 0) return images;
  for (const part of chunks([...new Set(itemIds)])) {
    const conditions = [
      inArray(mediaAssets.itemId, part), eq(mediaAssets.isDeleted, 0), eq(mediaAssets.kind, 'image'), isNotNull(mediaAssets.lightBytes),
    ];
    const rows = await executor.select({
      itemId: mediaAssets.itemId, sha256: mediaAssets.sha256, width: mediaAssets.width, height: mediaAssets.height,
      title: mediaAssets.title, isCover: mediaAssets.isCover, sortOrder: mediaAssets.sortOrder, id: mediaAssets.id,
    }).from(mediaAssets).where(and(...conditions));
    rows.sort((a, b) => (b.isCover - a.isCover) || (a.sortOrder - b.sortOrder) || (a.id - b.id));
    for (const row of rows) {
      const itemId = Number(row.itemId);
      const list = images.get(itemId) ?? [];
      // one file may be filed twice for an item; the site shows it once
      if (list.some(image => image.sha256 === row.sha256)) continue;
      if (list.length >= most) continue;
      list.push({ sha256: row.sha256, width: row.width, height: row.height, alt: row.title.trim(), isCover: row.isCover === 1 });
      images.set(itemId, list);
    }
  }
  return images;
}

/** The later of a kept instant and a stored time (a row's `timestamptz`, as the driver gives it); a time that cannot be read changes nothing */
const later = (a: string | undefined, b: unknown): string | undefined => {
  const time = typeof b === 'string' && b ? Date.parse(serverTimestampToUtcIso(b) ?? '') : NaN;
  if (Number.isNaN(time)) return a;
  return a === undefined || time > Date.parse(a) ? new Date(time).toISOString() : a;
};

/**
 * v12 phase 10c (the sitemap's `lastmod`): when each item's page on the site last changed, as far as a row records it
 * (an ISO instant in UTC): the item's row of the site (publishing, address, search title and description, order), its
 * image rows in the library (a change of the row, or its removal, which the library times in `deleted_at`) and its
 * price in the site's price list. It is a hint for a search engine, not a record: the item card has no time of its own,
 * so a change of the item's name, description, material, colour, size, category or collections alone does not move it
 * (the day is then older than the truth), and a save that changes nothing a visitor sees (an image's tags, a row of the
 * site saved as it was) moves it all the same. Stock never moves it: that would tell when an item sells.
 */
export async function changedAtOf(executor: DbExecutor, itemIds: number[], priceList: string): Promise<Map<number, string>> {
  const changed = new Map<number, string>();
  const timeZone = await getDisplayTimezone();
  const note = (itemId: number | null, at: unknown) => {
    if (itemId === null) return;
    const next = later(changed.get(itemId), at);
    if (next !== undefined) changed.set(itemId, next);
  };
  for (const part of chunks([...new Set(itemIds)])) {
    const rows = await executor.select({ itemId: storefrontProducts.itemId, at: storefrontProducts.updatedAt }).from(storefrontProducts)
      .where(inArray(storefrontProducts.itemId, part));
    for (const row of rows) note(row.itemId, row.at);
    const images = await executor.select({
      itemId: mediaAssets.itemId,
      // removing an image writes `deleted_at` and leaves `updated_at` as it was
      at: sql<string | null>`max(greatest(${mediaAssets.updatedAt}, coalesce(${mediaAssets.deletedAt}, ${mediaAssets.updatedAt})))`,
    }).from(mediaAssets)
      .where(and(inArray(mediaAssets.itemId, part), eq(mediaAssets.kind, 'image'))).groupBy(mediaAssets.itemId);
    for (const row of images) note(row.itemId, row.at);
    if (!priceList) continue;
    const prices = await pricesInForce(executor, part);
    for (const price of ItemPricingService.filterActivePrices(prices, [priceList])) {
      note(Number(price.itemId), price.createdAt);
      note(Number(price.itemId), price.updatedAt);
      // v12 (request 25): a price recorded beforehand changes the page on the day it starts
      note(Number(price.itemId), zonedDayStartUtc(String(price.effectiveFrom), timeZone));
    }
  }
  return changed;
}
