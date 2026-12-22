import { describe, expect, it } from 'vitest';
import { financialRatiosOf } from '../../lib/accounting/financialRatios';

// v10.1.46 closing sweep, OBS-R1-53 (server part): the financial ratios add and subtract amounts with FinancialMath,
// never with JS + / -, like every other report total (AGENTS §1.8). Since v12 the calculation is one function, so the
// amounts themselves are checked: 0.3 - 0.1 is 0.19999999999999998 and 0.1 + 0.2 is 0.30000000000000004 in plain JS.
describe('OBS-R1-53: financial ratio amounts are decimal', () => {
  it('net working capital and the total of the assets are exact', () => {
    const amounts = {
      totalCurrentAssets: 0.3, totalNonCurrentAssets: 0, totalCurrentLiabilities: 0.1, totalEquity: 0.2,
      totalRevenue: 0, totalCostOfSales: 0, grossProfit: 0, operatingProfit: 0, netProfit: 0,
      cashAndBankBalance: 0, chequesReceivableBalance: 0, receivablesBalance: 0, inventoryBalance: 0.1, quickAssets: 0.2,
    };
    const ratios = financialRatiosOf(amounts, 1);
    expect(ratios.netWorkingCapital).toBe(0.2);
    expect(ratios.quickRatio).toBe(2);
    expect(financialRatiosOf({ ...amounts, totalCurrentAssets: 0.1, totalNonCurrentAssets: 0.2 }, 1).totalAssets).toBe(0.3);
  });
});
