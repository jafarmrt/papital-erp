import { and, desc, eq, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { storefrontReviews } from '../../db/schema.js';
import { NotFoundError } from '../../errors/customErrors.js';
import {
  REVIEWS_PAGE_SIZE, roundedAverage, type StorefrontProductReviews,
} from '../../lib/storefront/storefrontReviewContracts.js';
import { publicItemsOnSale } from './storefrontCatalog.service.js';
import { reviewsOn } from './storefrontReviewSwitch.js';
import { shownReviews } from './storefrontReviewRatings.js';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): what the site shows of the reviews, read only. Only accepted
 * reviews that their buyer did not remove are counted or shown, and of each only the first name it was written under,
 * its stars, its text, its day and «پاسخ پاپیتال»: never the account, the order, a phone, an email or a city. While
 * «نظر خریداران روی سایت باشد» is off nothing is counted and the list is the same 404 as an unknown product.
 */
/** `GET /products/:slug/reviews?page=`: a page of the accepted reviews of a product on the site, the newest first */
export async function productReviews(slug: string, page: number): Promise<StorefrontProductReviews> {
  if (!await reviewsOn(orm)) throw new NotFoundError('پیدا نشد');
  const product = (await publicItemsOnSale()).find(item => item.slug === slug);
  if (!product) throw new NotFoundError('محصول پیدا نشد.', undefined, 'STOREFRONT_PRODUCT_NOT_FOUND');
  const ofItem = and(shownReviews, eq(storefrontReviews.itemId, product.itemId));
  const byStars = await orm.select({ stars: storefrontReviews.stars, count: sql<number>`count(*)::int` })
    .from(storefrontReviews).where(ofItem).groupBy(storefrontReviews.stars);
  const stars: StorefrontProductReviews['stars'] = [0, 0, 0, 0, 0];
  for (const row of byStars) if (row.stars >= 1 && row.stars <= 5) stars[row.stars - 1] = Number(row.count);
  const count = stars.reduce((a, b) => a + b, 0);
  const sum = stars.reduce((total, n, i) => total + n * (i + 1), 0);
  const rows = count === 0 ? [] : await orm.select({
    name: storefrontReviews.displayName, stars: storefrontReviews.stars, text: storefrontReviews.body, reply: storefrontReviews.reply,
    day: sql<string>`to_char(${storefrontReviews.writtenAt} AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD')`,
  }).from(storefrontReviews).where(ofItem)
    .orderBy(desc(storefrontReviews.writtenAt), desc(storefrontReviews.id))
    .limit(REVIEWS_PAGE_SIZE).offset((page - 1) * REVIEWS_PAGE_SIZE);
  return {
    average: roundedAverage(sum, count), count, stars,
    data: rows.map(r => ({ name: r.name, stars: r.stars, text: r.text, day: r.day, reply: r.reply })),
    page, pageSize: REVIEWS_PAGE_SIZE,
  };
}
