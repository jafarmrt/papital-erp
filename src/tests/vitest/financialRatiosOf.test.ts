import { describe, expect, it } from 'vitest';
import { financialRatiosOf, type RatioAmounts } from '../../lib/accounting/financialRatios';

const NOTHING: RatioAmounts = {
  totalCurrentAssets: 0, totalNonCurrentAssets: 0, totalCurrentLiabilities: 0, totalEquity: 0,
  totalRevenue: 0, totalCostOfSales: 0, grossProfit: 0, operatingProfit: 0, netProfit: 0,
  cashAndBankBalance: 0, chequesReceivableBalance: 0, receivablesBalance: 0, inventoryBalance: 0,
};
const COMPANY: RatioAmounts = {
  totalCurrentAssets: 2_000, totalNonCurrentAssets: 500, totalCurrentLiabilities: 1_000, totalEquity: 1_500,
  totalRevenue: 900, totalCostOfSales: 300, grossProfit: 600, operatingProfit: 300, netProfit: 180,
  cashAndBankBalance: 400, chequesReceivableBalance: 150, receivablesBalance: 450, inventoryBalance: 600,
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
