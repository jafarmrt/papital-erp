import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { storefrontReviews } from '../../db/schema.js';
import { roundedAverage, type StorefrontRating } from '../../lib/storefront/storefrontReviewContracts.js';
import { reviewsOn } from './storefrontReviewSwitch.js';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): the small stars and count of a card and a product page,
 * apart from the reviews' own routes so the catalog reads them without their code. Only accepted reviews their buyer did
 * not remove count.
 */
export const shownReviews = and(eq(storefrontReviews.status, 'accepted'), eq(storefrontReviews.isDeleted, 0));

/** The rating of each of these items that has at least one accepted review; none while the switch is off */
export async function ratingsOf(executor: DbExecutor, itemIds: readonly number[]): Promise<Map<number, StorefrontRating>> {
  if (itemIds.length === 0 || !await reviewsOn(executor)) return new Map();
  const rows = await executor.select({
    itemId: storefrontReviews.itemId, count: sql<number>`count(*)::int`, sum: sql<number>`sum(${storefrontReviews.stars})::int`,
  }).from(storefrontReviews).where(and(shownReviews, inArray(storefrontReviews.itemId, [...itemIds]))).groupBy(storefrontReviews.itemId);
  return new Map(rows.map(r => [r.itemId, { average: roundedAverage(Number(r.sum), Number(r.count)), count: Number(r.count) }]));
}

