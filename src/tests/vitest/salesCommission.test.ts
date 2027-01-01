import { describe, expect, it } from 'vitest';
import { fin } from '../../lib/financialDecimal';
import { commissionDue, commissionMonths, commissionSteps, earnedUntil, targetMonths, type CommissionInvoice, type CommissionPayslip } from '../../lib/salesCommission/commissionLedger';
import { commissionTermOn, commissionTermsRefusal, type CommissionTerm } from '../../lib/salesCommission/commissionTerms';

const M = 10_000_000; // one million toman, in rials
/** Mehr 1405 is 2026-09-23 to 2026-10-22, Aban 1405 is 2026-10-23 to 2026-11-21 */
const [MEHR_1, MEHR_30, ABAN_30] = ['2026-09-23', '2026-10-22', '2026-11-21'];
const TERMS: CommissionTerm[] = [{ effectiveFrom: MEHR_1, percent: 3, monthlyTarget: 200 * M, targetBonus: 2 * M }];

const invoice = (over: Partial<CommissionInvoice>): CommissionInvoice =>
  ({ id: 1, date: '2026-09-25', rate: 1, net: 0, extra: 0, changes: [], receipts: [], ...over });
const amounts = (inv: CommissionInvoice, terms = TERMS) => commissionSteps(inv, terms).map(s => [s.day, s.base.toNumber(), s.commission.toNumber()]);

describe('the commission of one invoice', () => {
  it('earns on the money received, without VAT and shipping', () => {
    // goods 80 after discount, 20 of VAT and shipping, half of it paid
    expect(amounts(invoice({ net: 80 * M, extra: 20 * M, receipts: [{ day: '2026-10-01', amount: 50 * M }] })))
      .toEqual([['2026-10-01', 40 * M, 1.2 * M]]);
  });

  it('counts money received before the invoice on the day of the invoice, and never more than it asks for', () => {
    expect(amounts(invoice({ net: 10 * M, receipts: [{ day: '2026-09-01', amount: 4 * M }, { day: '2026-09-28', amount: 9 * M }] })))
      .toEqual([['2026-09-25', 4 * M, 0.12 * M], ['2026-09-28', 6 * M, 0.18 * M]]);
  });

  it('takes the percent of the day the money came', () => {
    const terms = [{ ...TERMS[0], percent: 2 }, { ...TERMS[0], effectiveFrom: '2026-10-10', percent: 5 }];
    const inv = invoice({ net: 100 * M, receipts: [{ day: '2026-10-09', amount: 50 * M }, { day: '2026-10-10', amount: 50 * M }] });
    expect(amounts(inv, terms).map(row => row[2])).toEqual([1 * M, 2.5 * M]);
  });

  it('gives nothing for money from before the first start day', () => {
    const inv = invoice({ date: '2026-09-01', net: 100 * M, receipts: [{ day: '2026-09-05', amount: 60 * M }, { day: '2026-09-23', amount: 40 * M }] });
    expect(amounts(inv).map(row => row[2])).toEqual([0, 1.2 * M]);
  });

  it('takes back of a return the part the invoice had earned', () => {
    const paid = { net: 100 * M, receipts: [{ day: '2026-09-26', amount: 100 * M }] };
    expect(amounts(invoice({ ...paid, changes: [{ day: '2026-10-25', net: -10 * M, extra: 0 }] }))[1]).toEqual(['2026-10-25', -10 * M, -0.3 * M]);
    expect(amounts(invoice({ ...paid, changes: [{ day: '2026-10-25', net: -100 * M, extra: 0 }] }))[1]).toEqual(['2026-10-25', -100 * M, -3 * M]);
  });

  it('does not take the return back twice when the refund is written on the invoice', () => {
    const inv = invoice({
      net: 100 * M, changes: [{ day: '2026-10-25', net: -10 * M, extra: 0 }],
      receipts: [{ day: '2026-09-26', amount: 100 * M }, { day: '2026-10-28', amount: -10 * M }],
    });
    expect(amounts(inv)).toHaveLength(2);
  });

  it('converts a foreign invoice at its own rate and leaves one without a rate out', () => {
    const inv = invoice({ net: 100, rate: 1_000_000, receipts: [{ day: '2026-10-01', amount: 50 }] });
    expect(amounts(inv)).toEqual([['2026-10-01', 50_000_000, 1_500_000]]);
    expect(amounts({ ...inv, rate: null })).toEqual([]);
  });

  it('gives nothing for an invoice that is free of charge', () => {
    expect(amounts(invoice({ net: 0, extra: 5 * M, receipts: [{ day: '2026-10-01', amount: 5 * M }] }))).toEqual([]);
  });
});

describe('the example of the approved design', () => {
  const a = invoice({ id: 1, net: 80 * M, extra: 1 * M, receipts: [{ day: '2026-10-01', amount: 40.5 * M }] });
  const b = invoice({ id: 2, net: 130 * M, receipts: [{ day: '2026-10-05', amount: 130 * M }], changes: [{ day: '2026-10-20', net: -10 * M, extra: 0 }] });
  const earnedBy = (invoices: CommissionInvoice[], sales: Array<[string, number]>) => (day: string) => {
    const months = commissionMonths(TERMS, ABAN_30);
    return earnedUntil(invoices.flatMap(inv => commissionSteps(inv, TERMS)), targetMonths(months, TERMS, new Map(sales)), day);
  };

  it('pays 6.8 million in Mehr and the rest of invoice A when it is received', () => {
    const inMehr = earnedBy([a, b], [['1405/07', 200 * M]]);
    expect(commissionDue(inMehr, [], MEHR_30).toNumber()).toBe(6.8 * M);
    const paid: CommissionPayslip[] = [{ id: 1, endIso: MEHR_30, calculated: 6.8 * M }];
    const later = earnedBy([{ ...a, receipts: [...a.receipts, { day: '2026-11-10', amount: 40.5 * M }] }, b], [['1405/07', 200 * M]]);
    expect(commissionDue(later, paid, ABAN_30).toNumber()).toBe(1.2 * M);
  });

  it('gives no bonus one rial below the target, nor before the month is over', () => {
    expect(earnedBy([a, b], [['1405/07', 200 * M - 1]])(MEHR_30).toNumber()).toBe(4.8 * M);
    expect(earnedBy([a, b], [['1405/07', 200 * M]])('2026-10-21').toNumber()).toBe(4.8 * M);
  });
});

describe('what is left for a payslip', () => {
  const earned = (rows: Array<[string, number]>) => (day: string) => rows.filter(([from]) => from <= day).reduce((sum, [, amount]) => sum.add(amount), fin(0));

  it('carries a return after the payment to the next payslip', () => {
    const payslips = [{ id: 1, endIso: MEHR_30, calculated: 100 }];
    expect(commissionDue(earned([[MEHR_1, 100], ['2026-10-25', -130]]), payslips, ABAN_30).toNumber()).toBe(-130);
    expect(commissionDue(earned([[MEHR_1, 100], ['2026-10-25', -30], ['2026-11-25', 50]]), [...payslips, { id: 2, endIso: ABAN_30, calculated: 0 }], '2026-12-21').toNumber()).toBe(20);
  });

  it('never pays a month twice when an older payslip is issued after a later one', () => {
    const by = earned([['2026-10-01', 70], ['2026-11-01', 30]]);
    expect(commissionDue(by, [{ id: 2, endIso: ABAN_30, calculated: 100 }], MEHR_30).toNumber()).toBe(0);
    // voided and issued again beside a later payslip that had only its own month
    expect(commissionDue(by, [{ id: 2, endIso: ABAN_30, calculated: 30 }], MEHR_30).toNumber()).toBe(70);
  });
});

describe('the numbers of a seller', () => {
  it('holds the numbers from their day on', () => {
    expect(commissionTermOn(TERMS, '2026-09-22')).toBeNull();
    expect(commissionTermOn(TERMS, MEHR_1)?.percent).toBe(3);
  });

  it('says why a list cannot be saved', () => {
    const code = (over: Partial<CommissionTerm>, more: CommissionTerm[] = []) => commissionTermsRefusal([{ ...TERMS[0], ...over }, ...more])?.code;
    expect(code({})).toBeUndefined();
    expect(code({ effectiveFrom: '' })).toBe('COMMISSION_TERM_DAY_MISSING');
    expect(code({}, TERMS)).toBe('COMMISSION_TERM_DAY_REPEATED');
    expect(code({ percent: 100.5 })).toBe('COMMISSION_PERCENT_INVALID');
    expect(code({ targetBonus: -1 })).toBe('COMMISSION_AMOUNT_NEGATIVE');
    expect(code({ monthlyTarget: 0 })).toBe('COMMISSION_TARGET_MISSING');
  });
});
