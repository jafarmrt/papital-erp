import { tehranDayOf } from '../../lib/storefront/storefrontCampaignRules.js';
import type { BestsellerDays } from '../../lib/storefront/storefrontPageParts.js';
import { netSoldQuantities } from '../reports/salesItemQuantities.js';

/**
 * Site design piece 16 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.12): «پرفروش‌ها» of a row of products, from real
 * sales. What each item sold in the last 30, 60 or 90 days (to today in Tehran), net of returns, read through the sales
 * report's own package and kept for half an hour (so a visit never sums the invoices). Only the order leaves this file:
 * the site gets the cards in that order, never a number of sales.
 *
 * One server process (`AGENTS.md` §9.1), so a module-level value is the whole cache. Under `NODE_ENV=test` nothing is kept
 * unless a test asks for it (`keepBestsellersFor`), so a regression that adds an invoice sees it at once.
 */
export const BESTSELLERS_KEEP_MS = 30 * 60_000;
const DAY_MS = 86_400_000;

let keepMs = process.env.NODE_ENV === 'test' ? 0 : BESTSELLERS_KEEP_MS;
const kept = new Map<BestsellerDays, { at: number; sold: ReadonlyMap<number, number> }>();
const pending = new Map<BestsellerDays, Promise<ReadonlyMap<number, number>>>();
/** Moves on with each reset, so a read that began before it never keeps its sums after it */
let generation = 0;

/** For a test: keep the sums this long (0 = read every time), and forget what is kept or still being read */
export function keepBestsellersFor(ms: number): void {
  keepMs = ms;
  generation += 1;
  kept.clear();
  pending.clear();
}

/** The first and last day (Tehran) of the last `days` days, today included */
export function bestsellerRange(days: BestsellerDays, now = new Date()): { from: string; to: string } {
  const to = tehranDayOf(now);
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  return { from, to };
}

/** How many of each item sold (net) in the last `days` days; only items that sold */
export async function soldInLast(days: BestsellerDays): Promise<ReadonlyMap<number, number>> {
  if (keepMs <= 0) return netSoldQuantities(bestsellerRange(days));
  const held = kept.get(days);
  if (held && Date.now() - held.at < keepMs) return held.sold;
  const waiting = pending.get(days);
  if (waiting) return waiting;
  const started = generation;
  const promise = netSoldQuantities(bestsellerRange(days)).then((sold) => {
    if (started === generation) kept.set(days, { at: Date.now(), sold });
    return sold;
  }).finally(() => { if (pending.get(days) === promise) pending.delete(days); });
  pending.set(days, promise);
  return promise;
}

/**
 * The items of a «پرفروش‌ها» row in order: the most sold first, then (those that sold as many, and every one that sold
 * nothing) the shop's own order, so the row is never empty or one product while little has sold
 */
export function bestsellerOrder<T extends { itemId: number }>(items: readonly T[], sold: ReadonlyMap<number, number>): T[] {
  return items.map((item, index) => ({ item, index, qty: sold.get(item.itemId) ?? 0 }))
    .sort((a, b) => b.qty - a.qty || a.index - b.index)
    .map(entry => entry.item);
}
