import type { DbExecutor } from '../../db/drizzle.js';
import { fin } from '../../lib/financialDecimal.js';
import type { AccountMappingKey } from '../../lib/accounting/accountMappingConcepts.js';
import type { IncomeStatementReport, StatementRow } from '../../lib/accounting/financialStatements.js';
import type { TrialBalanceRow } from '../../types/accounting.types.js';
import { AccountMappingService, DEFAULT_ACCOUNT_MAPPINGS } from './accountMapping.service.js';
import { ChartOfAccountsService } from './chartOfAccounts.service.js';

/**
 * v12: the sections of the income statement, from the subsidiary rows of the trial balance.
 *
 * Sales and their cost make the gross profit, the expenses the operating profit, and what the shop does not earn or lose by
 * selling comes after it: every account of the general account «سایر درآمدهای عملیاتی و غیرعملیاتی», the accounts mapped to
 * the exchange gain and the donated goods, and the exchange loss, so both sides of an exchange difference stand together. An
 * account mapped to sales stays with the sales wherever it is. A row is a subsidiary account, so an exchange loss mapped to
 * an account under another one stays in the row of that one.
 */

const OTHER_INCOME_GENERAL = '52';
const SALES: readonly AccountMappingKey[] = ['salesRevenueAccountCode', 'salesDiscountAccountCode', 'serviceRevenueAccountCode'];
const OTHER_INCOME: readonly AccountMappingKey[] = ['fxGainAccountCode', 'donatedGoodsIncomeAccountCode'];
const OTHER_LOSS: AccountMappingKey = 'fxLossAccountCode';

/** tells whether a row stands after the operating profit */
async function otherIncomeRule(tx?: DbExecutor): Promise<(row: TrialBalanceRow) => boolean> {
  const [chart, mapped] = await Promise.all([
    ChartOfAccountsService.getAllAccounts(tx), AccountMappingService.resolveAccounts([...SALES, ...OTHER_INCOME, OTHER_LOSS], tx),
  ]);
  const codes = mapped.map(account => account?.code);
  const sales = new Set(codes.slice(0, SALES.length));
  const income = new Set(codes.slice(SALES.length, SALES.length + OTHER_INCOME.length));
  const losses = new Set([codes[codes.length - 1], DEFAULT_ACCOUNT_MAPPINGS[OTHER_LOSS]]);
  const generalId = chart.find(account => account.level === 'general' && account.code === OTHER_INCOME_GENERAL)?.id;
  return row => {
    if (row.accountType === 'expense') return losses.has(row.code);
    if (row.accountType !== 'revenue' || sales.has(row.code)) return false;
    return income.has(row.code) || (row.parentId ? row.parentId === generalId : row.code.startsWith(OTHER_INCOME_GENERAL));
  };
}

export async function buildIncomeStatement(trial: TrialBalanceRow[], tx?: DbExecutor): Promise<IncomeStatementReport> {
  const isOther = await otherIncomeRule(tx);

  /** the rows of a section with an amount and their sum; `income` counts the credit side, else the debit side */
  const section = (belongs: (row: TrialBalanceRow) => boolean, side: 'income' | 'cost') => {
    const rows: StatementRow[] = [];
    let total = fin(0);
    for (const row of trial) {
      if (!belongs(row)) continue;
      const amount = side === 'income' ? fin(row.creditTurnover).subtract(row.debitTurnover) : fin(row.debitTurnover).subtract(row.creditTurnover);
      if (amount.isZero()) continue;
      rows.push({ code: row.code, name: row.name, amount: amount.toNumber() });
      total = total.add(amount);
    }
    return { rows, total };
  };

  const revenue = section(row => row.accountType === 'revenue' && !isOther(row), 'income');
  const cost = section(row => row.accountType === 'cost_of_sales', 'cost');
  const expenses = section(row => row.accountType === 'expense' && !isOther(row), 'cost');
  const other = section(isOther, 'income');
  const grossProfit = revenue.total.subtract(cost.total);
  const operatingProfit = grossProfit.subtract(expenses.total);

  return {
    revenues: revenue.rows,
    totalRevenue: revenue.total.toNumber(),
    costOfSales: cost.rows,
    totalCostOfSales: cost.total.toNumber(),
    grossProfit: grossProfit.toNumber(),
    operatingExpenses: expenses.rows,
    totalOperatingExpenses: expenses.total.toNumber(),
    operatingProfit: operatingProfit.toNumber(),
    otherIncome: other.rows,
    totalOtherIncome: other.total.toNumber(),
    netProfit: operatingProfit.add(other.total).toNumber(),
  };
}
