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
      const acc = await accountIdsByCode('1001', '5', '50', '52', '60', '70', '5001', '6001', '7008', '7009');
      const make = async (code: string, parentId: number | null, accountType: 'revenue' | 'expense' | 'cost_of_sales', level: 'general' | 'subsidiary' = 'subsidiary') => (await ChartOfAccountsService.createAccount({
        code, name: `V12 income ${code}`, level, parentId, accountType, nature: accountType === 'revenue' ? 'credit' : 'debit',
      })).id;
      const cash = acc['1001'];
      const earn = (account: number, amount: number) => postApproved(firstDay, cash, account, amount, 'V12 income mapped');
      const spend = (account: number, amount: number) => postApproved(firstDay, account, cash, amount, 'V12 income mapped');
      await earn(acc['5001'], 1_000);
      await spend(acc['6001'], 200);
      await spend(acc['7008'], 1);
      await spend(acc['7009'], 17);
      // the parent decides, not the code; without a parent the code does
      await earn(await make('5091', acc['52'], 'revenue'), 3);
      await earn(await make('5291', acc['50'], 'revenue'), 5);
      await earn(await make('5292', null, 'revenue'), 7);
      await earn(await make('5391', await make('53', acc['5'], 'revenue', 'general'), 'revenue'), 11);
      const before = { revenue: 1_016, cost: 200, gross: 816, expenses: 17, operating: 799, other: 9, net: 808, otherRows: '5091:3 5292:7 7008:-1' };
      const problems = differ('standard', summary(await readStatement()), before);

      // mapped later: exchange gain and donated goods among the sales, sales accounts among the other income, the loss in the cost
      await earn(await make('5092', acc['50'], 'revenue'), 20);
      await earn(await make('5093', acc['50'], 'revenue'), 30);
      await earn(await make('5293', acc['52'], 'revenue'), 40);
      await spend(await make('5294', acc['52'], 'revenue'), 50);
      await earn(await make('5295', acc['52'], 'revenue'), 60);
      await spend(await make('6091', acc['60'], 'cost_of_sales'), 70);
      await AccountMappingService.saveMappings({
        fxGainAccountCode: '5092', donatedGoodsIncomeAccountCode: '5093', fxLossAccountCode: '6091',
        salesRevenueAccountCode: '5293', salesDiscountAccountCode: '5294', serviceRevenueAccountCode: '5295',
      });
      problems.push(...differ('mapped', summary(await readStatement()), {
        revenue: 1_066, cost: 200, gross: 866, expenses: 17, operating: 849, other: -11, net: 838, otherRows: '5091:3 5092:20 5093:30 5292:7 6091:-70 7008:-1',
      }));
      // one account of the sales and of the other income is a sale, and the cost of goods sold never leaves the cost
      await AccountMappingService.saveMappings({ fxGainAccountCode: '5293', fxLossAccountCode: '6001' });
      problems.push(...differ('mapped twice', summary(await readStatement()), {
        revenue: 1_086, cost: 270, gross: 816, expenses: 17, operating: 799, other: 39, net: 838, otherRows: '5091:3 5093:30 5292:7 7008:-1',
      }));
      assertNoProblems(problems);
      return 'the general account, then the mapped accounts, decide the section; the net profit stays the same';
    }));
  }

  return results;
}
