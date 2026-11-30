/**
 * v12 phase 10h (start plan §7.2 «۱۰ح», decision 21): what the site shows of an item's «قیمت پیش از تخفیف». The ERP
 * sends it only while it is above the price, with the «٪» it reckoned itself; the site checks that again and draws
 * nothing it would not trust: a price before that is not whole rials or not above the price, or a percent that is not a
 * whole number from 1 to 99. It is shown only: the price a buyer pays is `retailPrice` (or their group's, in the cart).
 */
export interface WasPrice {
  compareAtPrice: string;
  discountPercent: number;
}

const WHOLE = /^[1-9]\d{0,19}$/;

export function wasPriceOf(card: { retailPrice: string; compareAtPrice?: unknown; discountPercent?: unknown }): WasPrice | null {
  const { retailPrice, compareAtPrice, discountPercent } = card;
  if (typeof compareAtPrice !== 'string' || !WHOLE.test(compareAtPrice) || !WHOLE.test(retailPrice)) return null;
  if (typeof discountPercent !== 'number' || !Number.isInteger(discountPercent) || discountPercent < 1 || discountPercent > 99) return null;
  if (BigInt(compareAtPrice) <= BigInt(retailPrice)) return null;
  return { compareAtPrice, discountPercent };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * v12 phase 11b: the last day of the sale on an item (a Tehran day `YYYY-MM-DD`), only when the ERP sent one and the
 * struck price it goes with is one the site draws; null otherwise. While a sale is on, `compareAtPrice` is the price the
 * sale is taken from, so a sale without a price to strike is never said.
 */
export function saleEndOf(card: { retailPrice: string; compareAtPrice?: unknown; discountPercent?: unknown; saleEndsOn?: unknown }): string | null {
  const { saleEndsOn } = card;
  if (typeof saleEndsOn !== 'string' || !DAY.test(saleEndsOn) || Number.isNaN(Date.parse(`${saleEndsOn}T12:00:00+03:30`))) return null;
  return wasPriceOf(card) ? saleEndsOn : null;
}

/**
 * v12 phase 11c: the sale a «صفحهٔ ویژه» goes with (its percent and last day), only while the ERP says it is on and only
 * when both are what a sale can be: a whole percent from 1 to 90 and a real Tehran day; null otherwise.
 */
export function campaignSaleOf(sale: unknown): { percent: number; endsOn: string } | null {
  if (typeof sale !== 'object' || sale === null) return null;
  const { percent, endsOn } = sale as { percent?: unknown; endsOn?: unknown };
  if (typeof percent !== 'number' || !Number.isInteger(percent) || percent < 1 || percent > 90) return null;
  if (typeof endsOn !== 'string' || !DAY.test(endsOn) || Number.isNaN(Date.parse(`${endsOn}T12:00:00+03:30`))) return null;
  return { percent, endsOn };
}
