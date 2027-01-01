import { describe, expect, it } from 'vitest';
import {
  addMonths, disposalResult, fixedAssetLifeProblem, fixedAssetMinCostProblem, isMonthKey, lastDepreciationMonth, monthFirstDay, monthLastDay, monthOfDay, monthsBeforeBooks,
  pendingDepreciation, proposedOpeningAccumulated, usefulLifeText,
} from '../../lib/accounting/fixedAssets';

/** v12 evaluation: the arithmetic of depreciation, with the examples the owner approved (amounts in rials) */
const KILN = { cost: 1_200_000_000, openingAccumulated: 0, purchaseDate: '2026-10-02', usefulLifeMonths: 120, firstMonth: '1405/08' };
const LAPTOP = { cost: 720_000_000, openingAccumulated: 0, purchaseDate: '2026-04-04', usefulLifeMonths: 36, firstMonth: '1405/02' };
const none = new Map<string, number>();
const sum = (rows: Array<{ amount: { toNumber(): number } }>) => rows.reduce((total, r) => total + r.amount.toNumber(), 0);

describe('the months of an asset', () => {
  it('start the month after the purchase and are equal: the two examples of the design', () => {
    const kiln = pendingDepreciation(KILN, none, '1405/12');
    expect(kiln.map(r => r.month)).toEqual(['1405/08', '1405/09', '1405/10', '1405/11', '1405/12']);
    expect(new Set(kiln.map(r => r.amount.toNumber()))).toEqual(new Set([10_000_000]));
    expect(KILN.cost - sum(kiln)).toBe(1_150_000_000);
    const laptop = pendingDepreciation(LAPTOP, none, '1405/12');
    expect([laptop.length, sum(laptop), LAPTOP.cost - sum(laptop)]).toEqual([11, 220_000_000, 500_000_000]);
  });

  it('end with the life, and the last one takes what rounding left', () => {
    const odd = { ...LAPTOP, cost: 100_000_001, usefulLifeMonths: 7 };
    const rows = pendingDepreciation(odd, none, '1499/12');
    expect(rows).toHaveLength(7);
    expect(rows[6].month).toBe(lastDepreciationMonth(odd.purchaseDate, 7));
    expect(sum(rows)).toBe(odd.cost);
    expect(rows.every(r => Number.isInteger(r.amount.toNumber()) && Math.abs(r.amount.toNumber() - odd.cost / 7) <= 1)).toBe(true);
  });

  it('another life spreads what is left over the months to come and leaves the posted ones', () => {
    const posted = new Map([['1405/02', 20_000_000], ['1405/03', 20_000_000]]);
    const rows = pendingDepreciation({ ...LAPTOP, usefulLifeMonths: 70 }, posted, '1499/12');
    expect(rows[0]).toMatchObject({ month: '1405/04' });
    expect(rows[0].amount.toNumber()).toBe(10_000_000);
    expect(sum(rows)).toBe(680_000_000);
  });

  it('a month taken back is posted again with the same amount', () => {
    const all = pendingDepreciation(LAPTOP, none, '1405/12');
    const posted = new Map(all.filter(r => r.month !== '1405/06').map(r => [r.month, r.amount]));
    expect(pendingDepreciation(LAPTOP, posted, '1405/12').map(r => [r.month, r.amount.toNumber()])).toEqual([['1405/06', 20_000_000]]);
  });

  it('nothing is due for an asset whose opening figure is its whole cost', () => {
    expect(pendingDepreciation({ ...KILN, openingAccumulated: KILN.cost }, none, '1499/12')).toEqual([]);
  });
});

describe('an asset older than the books', () => {
  it('the years before are one figure: the months after the purchase up to the first month here', () => {
    // bought in Mehr 1403: 5 months of that year and all of 1404
    expect(monthsBeforeBooks('2024-10-02', 120, '1405/01')).toBe(17);
    expect(proposedOpeningAccumulated(1_200_000_000, '2024-10-02', 120, '1405/01').toNumber()).toBe(170_000_000);
  });
  it('never more than its cost', () => {
    expect(proposedOpeningAccumulated(900_000_001, '2010-10-02', 36, '1405/01').toNumber()).toBe(900_000_001);
  });
});

describe('the months of the calendar', () => {
  it('cross the year and know the leap Esfand', () => {
    expect([addMonths('1405/12', 1), addMonths('1405/01', -1), monthOfDay('2027-03-20')]).toEqual(['1406/01', '1404/12', '1405/12']);
    expect([monthFirstDay('1405/01'), monthLastDay('1405/12'), monthLastDay('1403/12')]).toEqual(['2026-03-21', '2027-03-20', '2025-03-20']);
    expect([isMonthKey('1405/13'), isMonthKey('1405/09')]).toEqual([false, true]);
  });
});

describe('the rest of the rules', () => {
  it('a disposal: profit, loss, and nothing', () => {
    expect([disposalResult(1_200, 50, 1_170), disposalResult(720, 160, 0), disposalResult(100, 100, 0)].map(r => r.toNumber())).toEqual([20, -560, 0]);
  });
  it('the useful life and the least cost', () => {
    expect([usefulLifeText(120), usefulLifeText(30), usefulLifeText(8)]).toEqual(['۱۰ سال', '۲ سال و ۶ ماه', '۸ ماه']);
    expect([fixedAssetLifeProblem(0), fixedAssetLifeProblem(601), fixedAssetLifeProblem(1.5)].every(Boolean)).toBe(true);
    expect(fixedAssetLifeProblem(600)).toBe('');
    const group = { name: 'گروه', minCost: 400_000_000 };
    expect(fixedAssetMinCostProblem(400_000_000, group, String)).toBe('');
    expect(fixedAssetMinCostProblem(399_999_999, group, String)).toContain('400000000');
  });
});
