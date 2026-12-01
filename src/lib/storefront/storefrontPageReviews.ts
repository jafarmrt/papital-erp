import { SECTION_TITLE_MAX, refuse, text, type SectionBackground } from './storefrontPageParts.js';

/**
 * Site design piece 18 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.14): «نظر خریداران», a part every page (and the
 * home page, and a «بستهٔ بخش‌ها») takes. It holds no review of its own: the site gets the newest accepted reviews that
 * have a text (site phase 12e), three or six, each under the same first name and stars the product page shows, with the
 * product it was written about. While «نظر خریداران روی سایت باشد» is off, or fewer than two such reviews are there, the
 * part is not sent. No review is ever written here or made up. Nothing here reads the database.
 */
export const REVIEWS_SECTION_TITLE = 'نظر خریداران';
export const REVIEWS_SECTION_COUNTS = [3, 6] as const;
export type ReviewsSectionCount = typeof REVIEWS_SECTION_COUNTS[number];
/** the part is sent only with at least this many reviews to show */
export const REVIEWS_SECTION_MIN = 2;
/** what the editor says under the part */
export const REVIEWS_SECTION_HINT = 'تازه‌ترین نظرهای پذیرفته‌ای که متن دارند، با نام کوچک و ستاره‌های خریدار و پیوند به همان محصول. وقتی «نظر خریداران روی سایت باشد» خاموش است یا کمتر از دو نظر این‌چنینی هست، این بخش روی سایت دیده نمی‌شود.';

export interface ReviewsSection {
  kind: 'reviews'; background: SectionBackground; hidden?: boolean;
  title: string; count: ReviewsSectionCount;
}

/** The part from whatever a request carried, rebuilt from its known fields alone */
export function reviewsSectionOf(raw: Record<string, unknown>, background: SectionBackground, keys: (...own: string[]) => void): ReviewsSection {
  keys('title', 'count');
  const count = raw.count ?? 3;
  if (!(REVIEWS_SECTION_COUNTS as readonly unknown[]).includes(count)) return refuse('«شمار نظرها» سه یا شش است.', 'STOREFRONT_PAGE_FIELD_INVALID');
  return { kind: 'reviews', background, title: text(raw.title ?? '', SECTION_TITLE_MAX, 'عنوان بخش'), count: count as ReviewsSectionCount };
}

/** The part as the audit row keeps it */
export const auditReviewsSection = (section: ReviewsSection): Record<string, unknown> => ({ title: section.title, count: section.count });
