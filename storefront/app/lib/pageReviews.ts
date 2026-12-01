import type { SectionBackground } from '@erp/storefront/storefrontPageParts';
import { REVIEW_NAME_MAX, REVIEW_TEXT_MAX } from '@erp/storefront/storefrontReviewContracts';
import { REVIEWS_SECTION_MIN } from '@erp/storefront/storefrontPageReviews';
import { cleanText, isBlank, type SitePageSection } from './pages';

/**
 * Site design piece 18 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.14): «نظر خریداران» as the site keeps it, rebuilt
 * from what it draws: up to six reviews, each with its first name, its stars (one to five), its text, its Tehran day and
 * the product it is about (by an address of lowercase Latin, so nothing in it leads out of `/p/`). A review missing any
 * of them is left out, and the part goes with two reviews or more, or not at all.
 */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// the ERP counts a text in characters, not in the halves an emoji is written in
const upTo = (value: string, max: number) => [...value].slice(0, max).join('');
export const PAGE_REVIEWS_MAX = 6;
type Review = Extract<SitePageSection, { kind: 'reviews' }>['reviews'][number];

function review(value: unknown): Review | null {
  if (!isRecord(value) || !isRecord(value.product)) return null;
  const { product } = value;
  const stars = value.stars;
  if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 1 || stars > 5) return null;
  if (typeof product.slug !== 'string' || product.slug.length > 200 || !SLUG.test(product.slug)) return null;
  const name = upTo(cleanText(value.name, REVIEW_NAME_MAX * 2), REVIEW_NAME_MAX).replace(/\s+/g, ' ').trim();
  const text = upTo(cleanText(value.text, REVIEW_TEXT_MAX * 2), REVIEW_TEXT_MAX).trim();
  const productName = cleanText(product.name, 300).replace(/\s+/g, ' ').trim();
  const day = typeof value.day === 'string' && DAY.test(value.day) ? value.day : '';
  if (isBlank(name) || isBlank(text) || isBlank(productName)) return null;
  return { name, stars, text, day, product: { slug: product.slug, name: productName } };
}

export function siteReviews(value: Record<string, unknown>, background: SectionBackground, title: string): SitePageSection | null {
  const reviews = (Array.isArray(value.reviews) ? value.reviews.slice(0, PAGE_REVIEWS_MAX) : []).flatMap(raw => review(raw) ?? []);
  return reviews.length >= REVIEWS_SECTION_MIN ? { kind: 'reviews', background, title, reviews } : null;
}
