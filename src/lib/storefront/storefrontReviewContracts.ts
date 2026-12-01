/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): «نظر خریداران», one contract for the server, the ERP and
 * the site app (`AGENTS.md` §6.5). Only a buyer account with a delivered order of an item may review it: one review per
 * account and item, 1 to 5 stars and an optional text. A review is on the site only once a colleague accepted it in
 * «نظرهای خریداران», and only under the buyer's first name (the owner's decision of 2026-12-01). Colleagues never change
 * a buyer's words or stars; they accept, reject, and may add «پاسخ پاپیتال». The switch «نظر خریداران روی سایت باشد» is
 * off by default (`AGENTS.md` §1.9b): until the shop turns it on the site shows no review and the API's review routes are
 * 404; the reviews stay in the ERP.
 */
export const STOREFRONT_REVIEW_SETTING_KEYS = { enabled: 'sf_reviews_enabled' } as const;

export const REVIEW_TEXT_MAX = 1000;
export const REVIEW_REPLY_MAX = 1000;
/** The first name shown under a review is cut to this many characters */
export const REVIEW_NAME_MAX = 40;
/** Accepted reviews a page of the product's list holds */
export const REVIEWS_PAGE_SIZE = 10;
/** Reviews a page of the ERP's list holds */
export const REVIEWS_ADMIN_PAGE_SIZE = 30;
/** Reviews in the product's structured data */
export const REVIEWS_IN_JSON_LD = 5;

export const REVIEW_STATUSES = ['pending', 'accepted', 'rejected'] as const;
export type ReviewStatus = typeof REVIEW_STATUSES[number];
export const REVIEW_STATUS_TITLES: Readonly<Record<ReviewStatus, string>> = { pending: 'تازه', accepted: 'پذیرفته', rejected: 'ردشده' };
export const isReviewStatus = (value: unknown): value is ReviewStatus => REVIEW_STATUSES.includes(value as ReviewStatus);
/** What a colleague may decide */
export const REVIEW_DECISIONS = ['accepted', 'rejected'] as const;
export type ReviewDecision = typeof REVIEW_DECISIONS[number];

/** The buyer's first name: the first word of the account's name, cut to `REVIEW_NAME_MAX` */
export function reviewFirstName(accountName: string): string {
  const first = String(accountName ?? '').trim().split(/\s+/u)[0] ?? '';
  return [...first].slice(0, REVIEW_NAME_MAX).join('') || 'خریدار';
}

/** A review's text as kept: the ends trimmed, Windows line ends as one, at most two blank lines in a row */
export const cleanReviewText = (text: string): string => String(text ?? '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** The average shown: one decimal */
export const roundedAverage = (sum: number, count: number): number => (count > 0 ? Math.round((sum / count) * 10) / 10 : 0);

/** A card's and a product page's rating: present only when the item has at least one accepted review */
export interface StorefrontRating {
  /** one decimal, 1 to 5 */
  average: number;
  count: number;
}

/** One accepted review as the site shows it: nothing else of the buyer or the order */
export interface StorefrontReview {
  name: string;
  stars: number;
  text: string;
  /** the Tehran day it was written or last edited, `YYYY-MM-DD` */
  day: string;
  /** «پاسخ پاپیتال», '' when none */
  reply: string;
}

/** `GET /products/:slug/reviews`: a page of the accepted reviews of a product, the newest first, and its summary */
export interface StorefrontProductReviews {
  average: number;
  count: number;
  /** how many accepted reviews gave 1, 2, 3, 4 and 5 stars (index 0 = one star) */
  stars: [number, number, number, number, number];
  data: StorefrontReview[];
  page: number;
  pageSize: number;
}

/** The buyer's own review, as the buyer sees it */
export interface StorefrontMyReview {
  id: number;
  slug: string;
  /** the product's name when the review was written (one gone from the site is listed by it) */
  name: string;
  onSite: boolean;
  stars: number;
  text: string;
  status: ReviewStatus;
  reply: string;
  /** when it was written or last edited */
  writtenAt: string;
}

/** `GET /account/reviews/product/:slug`: whether this buyer may review this product, and their review of it */
export interface StorefrontReviewState {
  eligible: boolean;
  /** the name the site would show under a review written now */
  shownAs: string;
  mine: StorefrontMyReview | null;
  /** why a buyer whose order arrived may not review: the account's earlier holder reviewed this item (a takeover) */
  reason?: 'reviewed-before';
  /** only in the answer of a write: false when the review was saved exactly as it was (nothing changed, nothing waits again) */
  changed?: boolean;
}

/** `GET /account/reviews`: the buyer's reviews, and the products of their delivered orders on the site they have not reviewed */
export interface StorefrontMyReviews {
  data: StorefrontMyReview[];
  toReview: Array<{ slug: string; name: string }>;
  shownAs: string;
}

export interface StorefrontReviewWrite {
  stars: number;
  text?: string;
}

/** One review as the ERP lists it */
export interface ReviewAdminRow {
  id: number;
  itemId: number;
  productName: string;
  sku: string;
  stars: number;
  text: string;
  displayName: string;
  /** the buyer account's own name and the delivered order the review stands on (for the colleague only) */
  accountName: string;
  orderNumber: string;
  status: ReviewStatus;
  reply: string;
  decidedBy: string;
  decidedAt: string;
  repliedBy: string;
  writtenAt: string;
  version: number;
}

export interface ReviewAdminList {
  data: ReviewAdminRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<ReviewStatus, number>;
  /** «نظر خریداران روی سایت باشد» */
  siteOn: boolean;
}

export interface ReviewDecisionInput {
  status: ReviewDecision;
  version: number;
}

export interface ReviewReplyInput {
  reply: string;
  version: number;
}
