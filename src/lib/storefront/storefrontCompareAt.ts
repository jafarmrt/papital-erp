import { fin, type DecimalValue } from '../financialDecimal.js';

/**
 * v12 phase 10h (start plan §7.2 «۱۰ح», decision 21): the «٪» of «قیمت پیش از تخفیف» beside a price, as the server
 * reckons it: how much less the price is than the price before, in whole percent rounded down and never under 1 (a
 * price a little below the old one still says «۱٪», never «۰٪»); null when there is nothing to show (no price, or the
 * price before is not above it). Exact on decimals: the percent is the largest whole p with p × before ≤ 100 × (before − price).
 */
export function discountPercentOf(before: DecimalValue, price: DecimalValue): number | null {
  const was = fin(before);
  const now = fin(price);
  if (!now.isPositive() || !was.greaterThan(now)) return null;
  const off = was.subtract(now).multiply(100);
  let percent = Math.floor(off.divide(was, 6).toNumber());
  while (percent > 0 && was.multiply(percent).greaterThan(off)) percent -= 1;
  while (was.multiply(percent + 1).lessThanOrEqual(off)) percent += 1;
  return Math.max(1, percent);
}
