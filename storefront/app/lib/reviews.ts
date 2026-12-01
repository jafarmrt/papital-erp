import { REVIEW_TEXT_MAX, type ReviewStatus } from '@erp/storefront/storefrontReviewContracts';
import { faDigits } from './format';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): the words of «نظر خریداران» shared by the product page and
 * «نظرهای من».
 */
/** A review's state as its buyer reads it */
export const REVIEW_STATE_TITLES: Readonly<Record<ReviewStatus, string>> = {
  pending: 'در انتظار تأیید فروشگاه', accepted: 'روی سایت است', rejected: 'پذیرفته نشد',
};

/** The words for `?review=` after a review form (a name a plain object has of its own, such as `__proto__`, is no word of it) */
export const REVIEW_NOTES: Readonly<Record<string, string>> = {
  saved: 'نظر شما ثبت شد و پس از تأیید فروشگاه روی سایت می‌آید.',
  removed: 'نظر شما پاک شد.',
  unchanged: 'نظرتان تغییری نکرد و همان‌طور که بود ماند.',
  stars: 'از یک تا پنج ستاره بدهید.',
  long: `متن نظر حداکثر ${REVIEW_TEXT_MAX.toLocaleString('fa-IR')} نویسه است.`,
  'not-eligible': 'فقط پس از رسیدن سفارشی که این کالا را داشته می‌توانید برای آن نظر بنویسید.',
  gone: 'این نظر یا این محصول دیگر پیدا نشد.',
  off: 'نوشتن نظر اکنون روی سایت نیست.',
  'reviewed-before': 'این قطعه پیش‌تر با همین حساب نظر گرفته است؛ از هر حساب برای هر قطعه یک نظر روی سایت می‌آید.',
  tomorrow: 'امروز چند بار نظرتان را دربارهٔ این کالا پاک کرده‌اید؛ فردا دوباره بنویسید.',
  later: 'نظر شما هنوز ثبت نشد؛ چند لحظهٔ دیگر دوباره امتحان کنید.',
};
export const reviewNote = (said: string | null): string => (said && Object.hasOwn(REVIEW_NOTES, said) ? REVIEW_NOTES[said] : '');

/** An average as the site writes it: one decimal, Persian digits and the Persian decimal sign («۴٫۵») */
export const faRating = (average: number): string => faDigits(average.toFixed(1)).replace('.', '٫');
