import type { TestCaseResult } from '../types.js';
import type { FinancialRatiosReport } from '../../lib/accounting/financialRatios.js';
import type { IncomeStatementReport } from '../../lib/accounting/financialStatements.js';
import { AccountMappingService } from '../../services/accounting/accountMapping.service.js';
import { ChartOfAccountsService } from '../../services/accounting/chartOfAccounts.service.js';
import { accountIdsByCode, assertNoProblems, inFiscalSandbox, postApproved, runCase, sandboxAdminClient, yearBounds, type ShouldRun } from './fiscalClosingTests.js';

/**
 * v12: the sections of the income statement: sales and their cost, the expenses, and after the operating profit the income
 * that is not of sales and the exchange loss.
 */
export async function runIncomeStatementTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const { firstDay, lastDay } = yearBounds(1395);

  const readStatement = async (): Promise<IncomeStatementReport> => {
    const res = await (await sandboxAdminClient()).get(`/api/accounting/reports/income-statement?startDate=${firstDay}&endDate=${lastDay}`);
    if (res.status !== 200) throw new Error(`income statement answered ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
    return res.body as IncomeStatementReport;
  };
  const summary = (s: IncomeStatementReport) => ({
    revenue: s.totalRevenue, cost: s.totalCostOfSales, gross: s.grossProfit, expenses: s.totalOperatingExpenses, operating: s.operatingProfit, other: s.totalOtherIncome, net: s.netProfit,
    otherRows: s.otherIncome.map(row => `${row.code}:${row.amount}`).join(' '),
  });
  const differ = (label: string, got: unknown, expected: unknown): string[] =>
    JSON.stringify(got) === JSON.stringify(expected) ? [] : [`${label}: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`];

  const otherId = 'reg_income_statement_other_income_v12';
  if (shouldRun(otherId, 'v12', 'reports', 'income', 'financial', 'accounting')) {
    await runCase(results, otherId, 'v12: income that is not of sales and the exchange loss stand after the operating profit, not in the gross profit', async () => inFiscalSandbox(async () => {
      const acc = await accountIdsByCode('1001', '1403', '5001', '5101', '5201', '5202', '5204', '6001', '7002', '7008');
      const post = (debit: string, credit: string, amount: number) => postApproved(firstDay, acc[debit], acc[credit], amount, `V12 income ${debit} ${credit}`);
      await post('1001', '5001', 520);
      await post('5101', '1001', 20);
      await post('6001', '1403', 250);
      await post('7002', '1001', 100);
      await post('1001', '5201', 1_000);
      await post('1001', '5202', 40);
      await post('1403', '5204', 5);
      await post('7008', '1001', 300);

      const res = await (await sandboxAdminClient()).get(`/api/accounting/reports/financial-ratios?asOfDate=${lastDay}`);
      const ratios = res.body.report as FinancialRatiosReport;
      assertNoProblems([
        ...differ('statement', summary(await readStatement()), {
          revenue: 500, cost: 250, gross: 250, expenses: 100, operating: 150, other: 745, net: 895, otherRows: '5201:1000 5202:40 5204:5 7008:-300',
        }),
        // the margins of the ratios are over the sales too
        ...differ('ratios', [ratios.totalRevenue, ratios.grossMargin, ratios.operatingMargin, ratios.netProfit], [500, 50, 30, 895]),
      ]);
      return 'sales 500, gross 250, operating 150, other income 745, net 895';
    }));
  }

  const mappedId = 'reg_income_statement_other_income_mapped_v12';
  if (shouldRun(mappedId, 'v12', 'reports', 'income', 'financial', 'accounting', 'mapping')) {
    await runCase(results, mappedId, 'v12: a mapped account decides its section of the income statement wherever it stands', async () => inFiscalSandbox(async () => {
      const acc = await accountIdsByCode('1001', '5', '7', '50', '52', '70', '5001', '5201', '7008', '7009');
      const make = async (code: string, parentId: number | null, accountType: 'revenue' | 'expense', level: 'general' | 'subsidiary' = 'subsidiary') => (await ChartOfAccountsService.createAccount({
        code, name: `V12 income ${code}`, level, parentId, accountType, nature: accountType === 'revenue' ? 'credit' : 'debit',
      })).id;
      const gain = await make('5091', acc['50'], 'revenue');
      const loss = await make('7091', acc['70'], 'expense');
      const freight = await make('5291', acc['52'], 'revenue');
      const rent = await make('5391', await make('53', acc['5'], 'revenue', 'general'), 'revenue');
      const post = (debit: number, credit: number, amount: number) => postApproved(firstDay, debit, credit, amount, 'V12 income mapped');
      const cash = acc['1001'];
      await post(cash, acc['5001'], 100);
      await post(cash, gain, 7);
      await post(loss, cash, 3);
      await post(cash, freight, 11);
      await post(cash, rent, 13);
      await post(acc['7008'], cash, 1);
      await post(acc['7009'], cash, 17);

      const before = summary(await readStatement());
      await AccountMappingService.saveMappings({ fxGainAccountCode: '5091', fxLossAccountCode: '7091', serviceRevenueAccountCode: '5291' });
      assertNoProblems([
        // unmapped: the general account decides, and an income account of another general account is a sale as before
        ...differ('standard', before, { revenue: 120, cost: 0, gross: 120, expenses: 20, operating: 100, other: 10, net: 110, otherRows: '5291:11 7008:-1' }),
        ...differ('mapped', summary(await readStatement()), { revenue: 124, cost: 0, gross: 124, expenses: 17, operating: 107, other: 3, net: 110, otherRows: '5091:7 7008:-1 7091:-3' }),
      ]);
      return 'the mapped gain and loss move after the operating profit, the mapped service income to the sales';
    }));
  }

  return results;
}
