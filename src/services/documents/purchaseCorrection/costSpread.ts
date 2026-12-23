import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';

/**
 * v12: a cost beside the price spread over the lines of a purchase in proportion to their weights (what each line cost, or its
 * quantity). The parts are whole rials and add up to the total exactly: each line takes the whole rials of its part, and the
 * rials left go one by one to the lines that lost the largest part of a rial, the first of equals first.
 */
export function spreadCost(total: FinancialDecimal, weights: readonly FinancialDecimal[]): FinancialDecimal[] {
  const sum = weights.reduce((acc, weight) => acc.add(weight), fin(0));
  if (!sum.isPositive()) return weights.map(() => fin(0));
  const exact = weights.map(weight => total.multiply(weight).divide(sum, 12));
  const parts = exact.map(part => (part.round(0).greaterThan(part) ? part.round(0).subtract(1) : part.round(0)));
  let rest = total.subtract(parts.reduce((acc, part) => acc.add(part), fin(0)));
  const lost = exact.map((part, place) => ({ place, by: part.subtract(parts[place]) }));
  lost.sort((a, b) => (a.by.equals(b.by) ? a.place - b.place : a.by.greaterThan(b.by) ? -1 : 1));
  for (const { place } of lost) {
    if (!rest.isPositive()) break;
    parts[place] = parts[place].add(1);
    rest = rest.subtract(1);
  }
  return parts;
}
