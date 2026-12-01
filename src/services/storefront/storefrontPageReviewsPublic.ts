import { and, desc, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { storefrontReviews } from '../../db/schema.js';
import { REVIEWS_SECTION_MIN, type ReviewsSectionCount } from '../../lib/storefront/storefrontPageReviews.js';
import type { StorefrontPageReview } from '../../lib/storefront/storefrontPagePublicContracts.js';
import { publicItemsOnSale } from './storefrontCatalog.service.js';
import { shownReviews } from './storefrontReviewRatings.js';
import { reviewsOn } from './storefrontReviewSwitch.js';

/**
 * Site design piece 18 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.14): the reviews of a «نظر خریداران» part, read
 * only. The newest accepted reviews their buyer did not remove that have a text, of products on the site now; of each only
 * what the product page shows of it (`storefrontReviewPublic.ts`): the first name it was written under, its stars, its
 * text and its day, with the product's address and name. Nothing while «نظر خریداران روی سایت باشد» is off, and nothing
 * when fewer than two are there, so the part is not sent.
 */
// spaces, control characters and the marks a reader does not see (a lone zero-width joiner of a Persian keyboard)
// eslint-disable-next-line no-control-regex
const UNSEEN = /[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
/** Whether a text has something to read: the site leaves out a review whose name or text has nothing (`pageReviews.ts`) */
const seen = (text: string) => text.replace(UNSEEN, '') !== '';

export async function pageReviews(count: ReviewsSectionCount): Promise<StorefrontPageReview[]> {
  if (!await reviewsOn(orm)) return [];
  const products = new Map((await publicItemsOnSale()).map(item => [item.itemId, item]));
  if (products.size === 0) return [];
  // the ids as one array, not one value each: a shop of thousands of items is still one short query
  const onSite = `{${[...products.keys()].join(',')}}`;
  const rows = await orm.select({
    itemId: storefrontReviews.itemId, name: storefrontReviews.displayName, stars: storefrontReviews.stars, text: storefrontReviews.body,
    day: sql<string>`to_char(${storefrontReviews.writtenAt} AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD')`,
  }).from(storefrontReviews)
    .where(and(shownReviews, sql`btrim(${storefrontReviews.body}) <> ''`, sql`${storefrontReviews.itemId} = ANY(${onSite}::int[])`))
    .orderBy(desc(storefrontReviews.writtenAt), desc(storefrontReviews.id))
    // a few more than shown, for a text the site would read as blank (only unseen marks), left out here as there
    .limit(count * 4);
  const reviews = rows.flatMap((row): StorefrontPageReview[] => {
    const product = products.get(row.itemId);
    return product && seen(row.text) && seen(row.name) ? [{ name: row.name, stars: row.stars, text: row.text, day: row.day, product: { slug: product.slug, name: product.name } }] : [];
  }).slice(0, count);
  return reviews.length >= REVIEWS_SECTION_MIN ? reviews : [];
}
