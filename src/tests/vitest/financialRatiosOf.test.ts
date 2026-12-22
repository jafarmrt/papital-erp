import { describe, expect, it } from 'vitest';
import { financialRatiosOf, type RatioAmounts } from '../../lib/accounting/financialRatios';

const NOTHING: RatioAmounts = {
  totalCurrentAssets: 0, totalNonCurrentAssets: 0, totalCurrentLiabilities: 0, totalEquity: 0,
  totalRevenue: 0, totalCostOfSales: 0, grossProfit: 0, operatingProfit: 0, netProfit: 0,
  cashAndBankBalance: 0, chequesReceivableBalance: 0, receivablesBalance: 0, inventoryBalance: 0, quickAssets: 0,
};
const COMPANY: RatioAmounts = {
  totalCurrentAssets: 2_000, totalNonCurrentAssets: 500, totalCurrentLiabilities: 1_000, totalEquity: 1_500,
  totalRevenue: 900, totalCostOfSales: 300, grossProfit: 600, operatingProfit: 300, netProfit: 180,
  cashAndBankBalance: 400, chequesReceivableBalance: 150, receivablesBalance: 450, inventoryBalance: 600, quickAssets: 1_400,
};

// v12: every ratio is made of the amounts the page shows beside it, and one without a divisor has no value
describe('financialRatiosOf', () => {
  it('makes every ratio from the amounts of the report', () => {
    expect(financialRatiosOf(COMPANY, 90)).toMatchObject({
      totalAssets: 2_500, totalLiabilities: 1_000, netWorkingCapital: 1_000,
      currentRatio: 2, quickRatio: 1.4, cashRatio: 0.4,
      debtRatio: 40, debtToEquityRatio: 66.7, equityRatio: 60,
      grossMargin: 66.7, operatingMargin: 33.3, netProfitMargin: 20, returnOnAssets: 7.2, returnOnEquity: 12,
      assetTurnover: 0.36, receivablesTurnover: 1.5, inventoryTurnover: 0.5,
      status: { liquidity: 'excellent', solvency: 'excellent', profitability: 'excellent', overallScore: 100 },
    });
  });

  it('gives the days of stock at the pace of the period, not of a whole year', () => {
    expect(financialRatiosOf(COMPANY, 90).inventoryTurnoverDays).toBe(180);
    expect(financialRatiosOf(COMPANY, 365).inventoryTurnoverDays).toBe(730);
    expect(financialRatiosOf(COMPANY, 0).inventoryTurnoverDays).toBeNull();
    expect(financialRatiosOf({ ...COMPANY, inventoryBalance: 0 }, 90)).toMatchObject({ inventoryTurnover: null, inventoryTurnoverDays: null });
    expect(financialRatiosOf({ ...COMPANY, totalCostOfSales: 0 }, 90)).toMatchObject({ inventoryTurnover: 0, inventoryTurnoverDays: null });
  });

  it('reads the efficiency of a short period at its yearly pace', () => {
    // 0.36 of the assets in 90 days is 1.46 in a year
    expect(financialRatiosOf(COMPANY, 90).status.efficiency).toBe('good');
    expect(financialRatiosOf(COMPANY, 365).status.efficiency).toBe('warning');
    expect(financialRatiosOf(COMPANY, 80).status.efficiency).toBe('excellent');
  });

  it('has no value, status or score where nothing was counted', () => {
    const empty = financialRatiosOf(NOTHING, 0);
    const { totalAssets, totalLiabilities, netWorkingCapital, periodDays, status, ...rest } = empty;
    expect([totalAssets, totalLiabilities, netWorkingCapital, periodDays]).toEqual([0, 0, 0, 0]);
    expect(status).toEqual({ liquidity: null, solvency: null, profitability: null, efficiency: null, overallScore: null });
    for (const key of Object.keys(NOTHING)) delete (rest as Record<string, unknown>)[key];
    expect(Object.values(rest).every(value => value === null)).toBe(true);
  });

  it('a company without debt is not marked critical, and its ratios to the debt stay empty', () => {
    const debtFree = financialRatiosOf({ ...COMPANY, totalCurrentLiabilities: 0, totalEquity: 2_500 }, 90);
    expect(debtFree).toMatchObject({ currentRatio: null, quickRatio: null, cashRatio: null, debtRatio: 0, debtToEquityRatio: 0 });
    expect(debtFree.status).toMatchObject({ liquidity: 'excellent', solvency: 'excellent', overallScore: 100 });
  });

  it('no debt counts as well covered without current assets too, and nothing to weigh adds and takes nothing', () => {
    const fixedOnly = financialRatiosOf({ ...NOTHING, totalNonCurrentAssets: 900, totalEquity: 900 }, 30);
    expect(fixedOnly.status).toEqual({ liquidity: 'excellent', solvency: 'excellent', profitability: null, efficiency: 'warning', overallScore: 90 });
    const breakEven = financialRatiosOf({ ...NOTHING, totalRevenue: 70, totalCostOfSales: 70 }, 30);
    expect(breakEven.status).toEqual({ liquidity: null, solvency: null, profitability: 'warning', efficiency: null, overallScore: 50 });
  });

  it('overdrawn current assets are not well covered, though nothing is owed', () => {
    const overdrawn = financialRatiosOf({ ...NOTHING, totalCurrentAssets: -500, quickAssets: -500, totalNonCurrentAssets: 900, totalEquity: 400 }, 30);
    expect(overdrawn.status).toMatchObject({ liquidity: null, overallScore: 65 });
    // stock covers the overdrawn bank, but not quickly
    const stockOnly = financialRatiosOf({ ...NOTHING, totalCurrentAssets: 200, quickAssets: -300, inventoryBalance: 500, totalEquity: 200 }, 30);
    expect(stockOnly.status).toMatchObject({ liquidity: 'excellent', overallScore: 80 });
  });

  it('the smallest loss is a loss in the score too', () => {
    const tiny = financialRatiosOf({ ...COMPANY, totalRevenue: 2_900_000_000_000, netProfit: -1 }, 90);
    expect(tiny.status).toMatchObject({ profitability: 'danger', overallScore: 70 });
  });

  it('reads the efficiency from the exact turnover of a year', () => {
    const of = (totalRevenue: number) => financialRatiosOf({ ...COMPANY, totalRevenue }, 365).status.efficiency;
    // 2,500 of assets
    expect([of(3_750), of(3_749), of(2_000), of(1_999)]).toEqual(['excellent', 'good', 'good', 'warning']);
  });

  it('a loss without sales is a loss', () => {
    const rentOnly = financialRatiosOf({ ...COMPANY, totalRevenue: 0, totalCostOfSales: 0, grossProfit: 0, operatingProfit: -900, netProfit: -900 }, 10);
    expect(rentOnly.netProfitMargin).toBeNull();
    expect(rentOnly.status).toMatchObject({ profitability: 'danger', overallScore: 70 });
  });

  it('expenses that other income pays exactly are still amounts of the period', () => {
    const none = { totalCurrentAssets: 0, totalNonCurrentAssets: 0, quickAssets: 0, totalCurrentLiabilities: 0, totalEquity: 0, totalRevenue: 0, totalCostOfSales: 0, grossProfit: 0, netProfit: 0 };
    expect(financialRatiosOf({ ...COMPANY, ...none, operatingProfit: -50 }, 10).status.overallScore).toBe(50);
    expect(financialRatiosOf({ ...COMPANY, ...none, operatingProfit: 0 }, 10).status.overallScore).toBeNull();
  });

  it.each<[string, Partial<RatioAmounts>, Partial<ReturnType<typeof financialRatiosOf>['status']>]>([
    // liabilities are 1,000 and assets 2,500 unless the case says otherwise; the best parts add up to 105, shown as 100
    ['current ratio 2', { totalCurrentAssets: 2_000 }, { liquidity: 'excellent', overallScore: 100 }],
    ['current ratio 1.99', { totalCurrentAssets: 1_990, totalNonCurrentAssets: 510 }, { liquidity: 'good', overallScore: 100 }],
    ['current ratio 1.5', { totalCurrentAssets: 1_500, totalNonCurrentAssets: 1_000 }, { liquidity: 'good', overallScore: 100 }],
    ['current ratio 1.49', { totalCurrentAssets: 1_490, totalNonCurrentAssets: 1_010 }, { liquidity: 'good', overallScore: 95 }],
    ['current ratio 1.2', { totalCurrentAssets: 1_200, totalNonCurrentAssets: 1_300 }, { liquidity: 'good', overallScore: 95 }],
    ['current ratio 1.19', { totalCurrentAssets: 1_190, totalNonCurrentAssets: 1_310 }, { liquidity: 'warning', overallScore: 95 }],
    ['current ratio 1', { totalCurrentAssets: 1_000, totalNonCurrentAssets: 1_500 }, { liquidity: 'warning', overallScore: 95 }],
    ['current ratio just under 1', { totalCurrentAssets: 999, totalNonCurrentAssets: 1_501 }, { liquidity: 'danger', overallScore: 75 }],
    ['quick ratio 1', { quickAssets: 1_000 }, { overallScore: 100 }],
    ['quick ratio just under 1', { quickAssets: 999 }, { overallScore: 95 }],
    ['quick ratio 0.7', { quickAssets: 700 }, { overallScore: 95 }],
    ['quick ratio just under 0.7', { quickAssets: 699 }, { overallScore: 85 }],
    ['debt just over 40 percent', { totalNonCurrentAssets: 499 }, { solvency: 'good', overallScore: 100 }],
    ['debt 50 percent', { totalNonCurrentAssets: 0 }, { solvency: 'good', overallScore: 100 }],
    ['debt just over 50 percent', { totalCurrentAssets: 1_999, totalNonCurrentAssets: 0 }, { solvency: 'good', overallScore: 90 }],
    ['debt just over 65 percent', { totalCurrentAssets: 1_538, totalNonCurrentAssets: 0 }, { solvency: 'warning', overallScore: 90 }],
    ['debt just over 70 percent', { totalCurrentAssets: 1_428, totalNonCurrentAssets: 0 }, { solvency: 'warning', overallScore: 65 }],
    ['margin just under 20 percent', { netProfit: 179.9 }, { profitability: 'good', overallScore: 100 }],
    ['margin 15 percent', { netProfit: 135 }, { profitability: 'good', overallScore: 100 }],
    ['margin just under 15 percent', { netProfit: 134.9 }, { profitability: 'good', overallScore: 95 }],
    ['margin 8 percent', { netProfit: 72 }, { profitability: 'good', overallScore: 95 }],
    ['margin just under 8 percent', { netProfit: 71.9 }, { profitability: 'warning', overallScore: 95 }],
    ['margin 5 percent', { netProfit: 45 }, { profitability: 'warning', overallScore: 95 }],
    ['margin just under 5 percent', { netProfit: 44.9 }, { profitability: 'warning', overallScore: 90 }],
    ['a loss of a thousandth', { netProfit: -0.9 }, { profitability: 'danger', overallScore: 70 }],
  ])('reads the level and the score from the exact ratio: %s', (_label, change, status) => {
    expect(financialRatiosOf({ ...COMPANY, ...change }, 90).status).toMatchObject(status);
  });

  it('debt without assets, a loss, and no equity give the lowest levels and no made-up percent', () => {
    const debtOnly = financialRatiosOf({ ...NOTHING, totalCurrentLiabilities: 500, totalEquity: -500, totalRevenue: 100, netProfit: -40 }, 30);
    expect(debtOnly).toMatchObject({ currentRatio: 0, debtRatio: null, debtToEquityRatio: null, returnOnEquity: null, returnOnAssets: null, netProfitMargin: -40 });
    expect(debtOnly.status).toMatchObject({ liquidity: 'danger', solvency: 'danger', profitability: 'danger', overallScore: 0 });
  });

  it('counts customers and their cheques together, and prepayments larger than both give no turnover', () => {
    expect(financialRatiosOf({ ...COMPANY, receivablesBalance: -100, chequesReceivableBalance: 400 }, 90).receivablesTurnover).toBe(3);
    expect(financialRatiosOf({ ...COMPANY, receivablesBalance: -900 }, 90).receivablesTurnover).toBeNull();
  });
});
