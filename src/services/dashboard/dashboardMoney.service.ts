import { presetRange } from '../../lib/reports/reportPeriods.js';
import type { DashboardMoney } from '../../lib/reports/reportCharts.js';
import { cashAndBankTotalsByCurrency } from '../accounting/accountingReport.service.js';
import { buildCashFlowReport } from '../accounting/treasury/cashFlowReport.js';
import { TreasuryService } from '../accounting/treasury.service.js';

/**
 * v12: the money tiles of the main dashboard. Both numbers already have a page of their own and are read by its rule: the cash
 * is «موجودی نقد و بانک‌ها» of the accounting dashboard, and what was collected this month is «از مشتریان» of the cash flow
 * report from the first of the Jalali month to today. Every currency stands apart, rials first.
 */
export async function dashboardMoney(todayIso: string): Promise<DashboardMoney> {
  const range = presetRange('this_month', todayIso) ?? { from: todayIso, to: todayIso };
  const [banks, flow] = await Promise.all([
    TreasuryService.getBankAccounts(),
    buildCashFlowReport({ startDate: range.from, endDate: range.to }),
  ]);
  return {
    range,
    cash: cashAndBankTotalsByCurrency(banks).map(({ currency, amount }) => ({ currency, amount: String(amount) })),
    collected: flow.currencies.map(({ currency, fromCustomers, totals }) => ({ currency, amount: fromCustomers, allReceipts: totals.receipts })),
  };
}
