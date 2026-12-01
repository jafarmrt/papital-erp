import {
  REVIEW_TEXT_MAX, isReviewStatus, type StorefrontMyReview, type StorefrontMyReviews, type StorefrontReviewState,
} from '@erp/storefront/storefrontReviewContracts';
import { accountCall, sessionOf, type ApiAnswer } from './account.server';
import { publicSettings } from './api.server';
import { isProductSlug } from './wishlist.server';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): «نظر خریداران» on this server.
 *
 * - The stars and the accepted reviews are there while the shop's switch is on; the form and «نظرهای من» only while the
 *   site also takes orders, as every account page (`reviewFormsOn`).
 * - Every answer of the shop is read field by field: a review is kept only with its own shape, and nothing it holds is
 *   ever read as markup (React writes it as text).
 */
export async function reviewFormsOn(): Promise<boolean> {
  const settings = await publicSettings();
  return settings.reviews === true && settings.ordering === true;
}

export const isReviewId = (value: unknown): boolean => typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value);

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');
const starsOf = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5 ? value : 0);

/** One of the buyer's reviews as the shop answered it, or null when it has not this shape */
export function myReviewOf(value: unknown): StorefrontMyReview | null {
  const v = (value ?? {}) as Record<string, unknown>;
  const stars = starsOf(v.stars);
  if (typeof v.id !== 'number' || !Number.isInteger(v.id) || v.id < 1 || !isProductSlug(v.slug) || !stars || !isReviewStatus(v.status)) return null;
  return {
    id: v.id, slug: v.slug as string, name: text(v.name, 200), onSite: v.onSite === true, stars, text: text(v.text, REVIEW_TEXT_MAX),
    status: v.status, reply: text(v.reply, REVIEW_TEXT_MAX), writtenAt: text(v.writtenAt, 40),
  };
}

/** The buyer's state for a product page: null for a guest, or when the shop could not answer just then */
export async function reviewStateFor(request: Request, slug: string): Promise<StorefrontReviewState | null> {
  if (!sessionOf(request)) return null;
  const answer = await accountCall<StorefrontReviewState>(request, 'GET', `/account/reviews/product/${slug}`);
  if (answer.status !== 200 || !answer.data) return null;
  return {
    eligible: answer.data.eligible === true, shownAs: text(answer.data.shownAs, 40), mine: myReviewOf(answer.data.mine),
    ...(answer.data.reason === 'reviewed-before' ? { reason: 'reviewed-before' as const } : {}),
  };
}

/** «نظرهای من»: the buyer's reviews and the products they may review */
export async function myReviews(request: Request): Promise<ApiAnswer<StorefrontMyReviews>> {
  const answer = await accountCall<StorefrontMyReviews>(request, 'GET', '/account/reviews');
  if (!answer.data) return answer;
  const data = Array.isArray(answer.data.data) ? answer.data.data.map(myReviewOf).filter((r): r is StorefrontMyReview => r !== null) : [];
  const toReview = Array.isArray(answer.data.toReview)
    ? answer.data.toReview.filter(p => isProductSlug(p?.slug)).map(p => ({ slug: p.slug, name: text(p.name, 200) }))
    : [];
  return { ...answer, data: { data, toReview, shownAs: text(answer.data.shownAs, 40) } };
}

export const writeReview = (request: Request, slug: string, stars: number, body: string) =>
  accountCall<StorefrontReviewState>(request, 'PUT', `/account/reviews/${slug}`, { stars, text: body });

export const removeReview = (request: Request, id: string) => accountCall<{ removed: true }>(request, 'DELETE', `/account/reviews/${id}`);
