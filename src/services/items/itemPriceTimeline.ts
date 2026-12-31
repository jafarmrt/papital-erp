import { and, asc, desc, eq, inArray, lte, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { itemPrices } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { money, type Money } from '../../lib/money.js';
import {
  comparePriceEntries, entryInForce, priceInForce, type PriceClosedAs, type PriceHistoryRow, type PriceHistoryStatus, type SalePriceOption,
} from '../../lib/items/priceTimeline.js';
import { priceListMatcher } from '../../lib/items/excelPriceColumns.js';
import { getStrategyCanonicalKey } from '../../utils.js';

/**
 * v12 (request 25): the only place that reads and writes `item_prices` as a timeline (docs/rules/items-pricing.md «Sale Price by
 * Its Start Day»). A price starts on its `effective_from`, past or future, so the price of a day is computed when it is read:
 * a future price becomes the current one on its day with no job behind it.
 */
export type PriceRow = typeof itemPrices.$inferSelect;

export const priceListKey = (row: { itemId: number; title: string }): string => `${row.itemId}|${getStrategyCanonicalKey(row.title)}`;

/** The live rows of items (all items without `itemIds`), by item and price list, in the order of their start */
export async function priceTimelines(
  executor: DbExecutor,
  itemIds?: number[],
  options: { until?: string; lock?: boolean } = {},
): Promise<Map<string, PriceRow[]>> {
  const lists = new Map<string, PriceRow[]>();
  if (itemIds?.length === 0) return lists;
  const conditions: SQL[] = [eq(itemPrices.isDeleted, 0)];
  if (itemIds) conditions.push(inArray(itemPrices.itemId, itemIds));
  if (options.until) conditions.push(lte(itemPrices.effectiveFrom, options.until));
  const query = executor.select().from(itemPrices).where(and(...conditions)).orderBy(asc(itemPrices.id));
  for (const row of await (options.lock ? query.for('update') : query)) {
    if (!getStrategyCanonicalKey(row.title)) continue;
    const key = priceListKey(row);
    const list = lists.get(key);
    if (list) list.push(row);
    else lists.set(key, [row]);
  }
  for (const list of lists.values()) list.sort(comparePriceEntries);
  return lists;
}

/** The price in force of every price list of the items on a day (today without `day`): one row per item and list */
export async function pricesInForce(executor: DbExecutor, itemIds?: number[], day?: string): Promise<PriceRow[]> {
  const on = day ?? await businessTodayIsoDate();
  const lists = await priceTimelines(executor, itemIds, { until: on });
  return [...lists.values()].flatMap(list => priceInForce(list, on) ?? []);
}

export interface PriceEntryWrite {
  /** null: from this day the list has no price */
  price: { amount: Money; currency: string } | null;
  effectiveFrom: string;
  reason?: string | null;
}

export interface PriceEntryPlan {
  /** the price the list had on that day before the write */
  before: PriceRow | undefined;
  /** rows that start on the same day and give way to the new one */
  replaces: PriceRow[];
  insert: PriceEntryWrite | null;
}

/** What a write does to the timeline of one list, or null when that day already has this price (or already has none) */
export function planPriceEntry(list: readonly PriceRow[], write: PriceEntryWrite): PriceEntryPlan | null {
  const before = priceInForce(list, write.effectiveFrom);
  const sameDay = list.filter(row => row.effectiveFrom === write.effectiveFrom);
  if (!write.price) {
    if (!before) return null;
    const rest = list.filter(row => row.effectiveFrom !== write.effectiveFrom);
    return { before, replaces: sameDay, insert: priceInForce(rest, write.effectiveFrom) ? write : null };
  }
  const same = before && before.price.equals(write.price.amount) && (before.currency || 'IRR') === write.price.currency;
  if (same && sameDay.length <= 1) return null;
  return { before, replaces: sameDay, insert: write };
}

/** Takes rows out of the timeline; the history keeps them with the reason they left */
export async function closePriceRows(tx: DbExecutor, ids: number[], closedAs: PriceClosedAs): Promise<void> {
  if (ids.length === 0) return;
  await tx.update(itemPrices).set({ isDeleted: 1, closedAs, updatedAt: new Date().toISOString() }).where(inArray(itemPrices.id, ids));
}

/** A new live row, recorded now */
export async function insertPriceRow(
  tx: DbExecutor, values: Pick<PriceRow, 'itemId' | 'title' | 'price' | 'currency' | 'effectiveFrom' | 'isRemoval' | 'reason'>,
): Promise<PriceRow> {
  const nowIso = new Date().toISOString();
  const [row] = await tx.insert(itemPrices).values({ ...values, createdAt: nowIso, updatedAt: nowIso, isDeleted: 0 }).returning();
  return row;
}

/** One row of an item's prices, live or closed */
export async function priceRowOf(executor: DbExecutor, itemId: number, priceId: number): Promise<PriceRow | undefined> {
  const [row] = await executor.select().from(itemPrices).where(and(eq(itemPrices.id, priceId), eq(itemPrices.itemId, itemId)));
  return row;
}

export async function writePriceEntry(tx: DbExecutor, itemId: number, title: string, plan: PriceEntryPlan): Promise<PriceRow | null> {
  await closePriceRows(tx, plan.replaces.map(row => row.id), plan.insert ? 'replaced' : 'withdrawn');
  if (!plan.insert) return null;
  const { price, effectiveFrom, reason } = plan.insert;
  return insertPriceRow(tx, {
    itemId, title, price: price?.amount ?? money(0), currency: price?.currency ?? plan.before?.currency ?? 'IRR',
    effectiveFrom, isRemoval: price ? 0 : 1, reason: reason?.trim() || null,
  });
}

/** Every price an item ever had, the newest start day first, with what each one is today */
export async function itemPriceHistory(executor: DbExecutor, itemId: number): Promise<PriceHistoryRow[]> {
  const today = await businessTodayIsoDate();
  const rows = await executor.select().from(itemPrices).where(eq(itemPrices.itemId, itemId))
    .orderBy(desc(itemPrices.effectiveFrom), desc(itemPrices.id));
  const live = Map.groupBy(rows.filter(row => row.isDeleted === 0), row => getStrategyCanonicalKey(row.title));
  const current = new Set([...live.values()].map(list => entryInForce(list, today)?.id));
  const statusOf = (row: PriceRow): PriceHistoryStatus => {
    if (row.isDeleted !== 0) return row.closedAs ?? 'deleted';
    if (row.effectiveFrom > today) return 'upcoming';
    return current.has(row.id) ? 'current' : 'past';
  };
  return rows.map(row => ({
    id: row.id, title: row.title, price: row.price.toNumber(), currency: row.currency, effectiveFrom: row.effectiveFrom,
    isRemoval: row.isRemoval, reason: row.reason, createdAt: row.createdAt, status: statusOf(row),
  }));
}

/**
 * The sale prices of an item for the day of a document: of each list the price in force on that day, or, when the list had
 * none then, today's price with `forDay: false`, so that the form can say so. Without a day it is today.
 */
export async function salePriceOptions(executor: DbExecutor, itemId: number, strategies: string[], day?: string): Promise<SalePriceOption[]> {
  const today = await businessTodayIsoDate();
  const on = day || today;
  const matcher = priceListMatcher(strategies);
  const lists = await priceTimelines(executor, [itemId], { until: on > today ? on : today });
  return [...lists.values()].flatMap((list) => {
    const ofDay = priceInForce(list, on);
    const row = ofDay ?? priceInForce(list, today);
    // v9.0.152 (TD-647): only the configured price lists are offered
    const title = row && matcher.match(row.title);
    return title ? [{
      id: row.id, itemId: row.itemId, title, price: row.price.toNumber(), currency: row.currency,
      effectiveFrom: row.effectiveFrom, forDay: ofDay !== undefined,
    }] : [];
  });
}
