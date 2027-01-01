import { periodBuckets, type PeriodBucket } from '../reports/reportPeriods.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';
import { commissionTermOn, type CommissionTerm } from './commissionTerms.js';

/**
 * v12 evaluation: what a seller has earned, worked out from the state of their invoices now (docs/rules/payroll.md «Sales
 * Commission»). No row of it is stored: a voided receipt, a return or another percent changes the result of the past, and the
 * next payslip pays or takes back the difference (`commissionDue`).
 *
 * For one invoice, on a day:
 *   net     = its lines after discount, with its price corrections, less its returns
 *   payable = net + VAT + shipping and service, corrected and returned the same way
 *   base    = (money received, at most payable) × net ÷ payable, in rials at the invoice's own rate
 * What the base rises by on a day earns the percent of that day. What it falls by takes back the same part of what the invoice
 * has earned so far. Every step is a whole rial, so the days of a month and the months of a year add up.
 */
export interface CommissionInvoice {
  id: number;
  /** ISO day of the invoice; money received before it counts on it */
  date: string;
  /** rials of one unit of its currency; null = a foreign invoice without a rate, which is left out */
  rate: DecimalValue | null;
  net: DecimalValue;
  /** VAT, shipping and service */
  extra: DecimalValue;
  /** returns (negative) and price corrections, in the currency of the invoice */
  changes: Array<{ day: string; net: DecimalValue; extra: DecimalValue }>;
  /** money received (a refund is negative), in the currency of the invoice */
  receipts: Array<{ day: string; amount: DecimalValue }>;
}

/** What one invoice adds to, or takes from, the base and the commission on a day, in rials */
export interface CommissionStep { invoiceId: number; day: string; base: FinancialDecimal; commission: FinancialDecimal }

const ZERO = fin(0);
const sumOf = <T>(rows: readonly T[], of: (row: T) => DecimalValue): FinancialDecimal => rows.reduce((sum, row) => sum.add(of(row)), ZERO);

/** The steps of one invoice, oldest first (`terms` oldest first) */
export function commissionSteps(invoice: CommissionInvoice, terms: readonly CommissionTerm[]): CommissionStep[] {
  const { rate } = invoice;
  if (rate === null) return [];
  const onDay = (day: string) => (day > invoice.date ? day : invoice.date);
  const days = [...new Set([...invoice.changes, ...invoice.receipts].map(event => onDay(event.day)))].sort();
  const steps: CommissionStep[] = [];
  let [base, commission] = [ZERO, ZERO];
  for (const day of days) {
    const changes = invoice.changes.filter(change => onDay(change.day) <= day);
    const net = fin(invoice.net).add(sumOf(changes, change => change.net));
    const payable = net.add(invoice.extra).add(sumOf(changes, change => change.extra));
    const received = sumOf(invoice.receipts.filter(receipt => onDay(receipt.day) <= day), receipt => receipt.amount);
    const counted = received.lessThan(payable) ? received : payable;
    const next = net.isPositive() && counted.isPositive() ? counted.multiply(net).divide(payable, 10).multiply(rate).round(0) : ZERO;
    if (next.equals(base)) continue;
    const percent = commissionTermOn(terms, day)?.percent ?? 0;
    const earned = next.greaterThan(base)
      ? commission.add(next.subtract(base).multiply(percent).divide(100, 10).round(0))
      : commission.multiply(next).divide(base, 10).round(0);
    steps.push({ invoiceId: invoice.id, day, base: next.subtract(base), commission: earned.subtract(commission) });
    [base, commission] = [next, earned];
  }
  return steps;
}

/** The bonus of one Jalali month: `reached` once its sales are at the target. It is earned on the last day of the month. */
export interface TargetMonth { month: PeriodBucket; target: FinancialDecimal; bonus: FinancialDecimal; sales: FinancialDecimal; reached: boolean }

/** The Jalali months from the first start day to `untilIso`, whole months also when the day is inside one */
export function commissionMonths(terms: readonly CommissionTerm[], untilIso: string): PeriodBucket[] {
  return terms.length === 0 ? [] : periodBuckets({ from: terms[0].effectiveFrom, to: untilIso }, 'month', 2400) ?? [];
}

/** Target, bonus and sales of each month; the numbers of a month are the ones in force on its last day */
export function targetMonths(months: readonly PeriodBucket[], terms: readonly CommissionTerm[], salesOfMonth: ReadonlyMap<string, DecimalValue>): TargetMonth[] {
  return months.map(month => {
    const term = commissionTermOn(terms, month.to);
    const [target, sales] = [fin(term?.monthlyTarget ?? 0), fin(salesOfMonth.get(month.key) ?? 0)];
    return { month, target, sales, bonus: fin(term?.targetBonus ?? 0), reached: target.isPositive() && sales.greaterThanOrEqual(target) };
  });
}

/** Everything earned up to and with a day: the steps and the bonuses of the months that have ended by then */
export function earnedUntil(steps: readonly CommissionStep[], targets: readonly TargetMonth[], dayIso: string): FinancialDecimal {
  return sumOf(steps.filter(step => step.day <= dayIso), step => step.commission)
    .add(sumOf(targets.filter(target => target.reached && target.month.to <= dayIso), target => target.bonus));
}

/** A live payslip that took a commission: what the calculation gave it, whatever amount it pays */
export interface CommissionPayslip { id: number; endIso: string; calculated: DecimalValue }

/** The last day any of these payslips, or this one, counts to */
export const lastCountedDay = (payslips: readonly CommissionPayslip[], endIso: string): string =>
  payslips.reduce((last, payslip) => (payslip.endIso > last ? payslip.endIso : last), endIso);

/**
 * What is left to pay with a payslip whose period ends on `endIso`; negative = more was paid than is earned, which waits for the
 * next payslip. A payslip of an older month is not given what a later one already paid, and the other way round: both the
 * payslips up to its end and all of them are measured against what was earned by then.
 */
export function commissionDue(earnedBy: (dayIso: string) => FinancialDecimal, payslips: readonly CommissionPayslip[], endIso: string): FinancialDecimal {
  const granted = (rows: readonly CommissionPayslip[]) => sumOf(rows, row => row.calculated);
  const own = earnedBy(endIso).subtract(granted(payslips.filter(payslip => payslip.endIso <= endIso)));
  const all = earnedBy(lastCountedDay(payslips, endIso)).subtract(granted(payslips));
  return own.lessThan(all) ? own : all;
}
