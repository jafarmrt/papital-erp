import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';

/**
 * The rate of one foreign voucher row that is worth a known number of rials (TD-261, TD-1030). Read by the vouchers of the
 * documents and by the settlement of a party's foreign balance, so it lives outside both packages.
 */

/** A rate of 1 is the rial document: its rows keep the document's rate */
export function isForeignRate(docRate: FinancialDecimal): boolean {
  return docRate.isPositive() && !docRate.equals(1);
}

/** نرخ ردیفی که ارزش ریالی کل آن irrTotal و مبلغ ارزی آن amount است؛ در سند ریالی همان نرخ سند */
export function rowExchangeRate(irrTotal: DecimalValue, amount: DecimalValue, docRate: DecimalValue): FinancialDecimal {
  const rate = fin(docRate);
  const foreign = fin(amount);
  if (!isForeignRate(rate) || !foreign.isPositive()) return rate.isPositive() ? rate : fin(1);
  return fin(irrTotal).divide(foreign, 4);
}

const RATE_STEP = fin('0.0001');
/** Upper bound of the rate search; an amount of at most 10,000 units always finds its rial within it */
const MAX_RATE_STEPS = 2000;

/**
 * v10.0.12 (TD-1030): a 4-decimal row rate at which the row's amount comes to exactly `targetRial` under the report rule
 * (amount × row rate, rounded to the rial; TD-260). The amount and the rate are both stored to 4 decimals, so
 * rial ÷ amount alone could miss the rial by one and leave a foreign voucher one rial out of balance; the nearest rate
 * that hits the rial is taken. When no 4-decimal rate hits it (an amount above 10,000 units), rial ÷ amount stays.
 */
export function rateForRial(amount: DecimalValue, targetRial: DecimalValue, docRate: DecimalValue): FinancialDecimal {
  const foreign = fin(amount);
  const target = fin(targetRial);
  const base = rowExchangeRate(target, foreign, docRate);
  if (!isForeignRate(fin(docRate)) || !foreign.isPositive()) return base;
  const hits = (rate: FinancialDecimal) => foreign.multiply(rate).round(0).equals(target);
  for (let k = 0; k <= MAX_RATE_STEPS; k++) {
    const up = base.add(RATE_STEP.multiply(k));
    // a part under half a rial is worth 0 rials: the smallest rate, never 0 (a foreign voucher row needs a positive rate)
    if (up.isPositive() && hits(up)) return up;
    const down = base.subtract(RATE_STEP.multiply(k));
    if (down.isPositive() && hits(down)) return down;
  }
  return base;
}
