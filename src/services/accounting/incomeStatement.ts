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
 * selling comes after it: every income account of the general account «سایر درآمدهای عملیاتی و غیرعملیاتی», the accounts
 * mapped to the exchange gain and the donated goods, and the exchange loss, so both sides of an exchange difference stand
 * together. An account mapped to the sales or their cost never moves there. A row is a subsidiary account, so a mapped
 * account of the last level stands where the subsidiary account above it stands.
 */

const OTHER_INCOME_GENERAL = '52';
const OF_SALES: readonly AccountMappingKey[] = ['salesRevenueAccountCode', 'salesDiscountAccountCode', 'serviceRevenueAccountCode', 'costOfGoodsSoldCode'];
const OTHER_INCOME: readonly AccountMappingKey[] = ['fxGainAccountCode', 'donatedGoodsIncomeAccountCode'];
const EXCHANGE_LOSS: AccountMappingKey = 'fxLossAccountCode';

/** what the rule reads of a subsidiary account */
export type StatementAccount = Pick<TrialBalanceRow, 'code' | 'accountType' | 'parentId'>;

/** tells whether a row stands after the operating profit; the budget and the cost centres leave out the same rows */
export async function otherIncomeRule(tx?: DbExecutor): Promise<(row: StatementAccount) => boolean> {
  const chart = await ChartOfAccountsService.getAllAccounts(tx);
  const codes = (await AccountMappingService.resolveAccounts([...OF_SALES, ...OTHER_INCOME, EXCHANGE_LOSS], tx)).map(account => account?.code);
  const ofSales = new Set(codes.slice(0, OF_SALES.length));
  const income = new Set(codes.slice(OF_SALES.length, OF_SALES.length + OTHER_INCOME.length));
  const losses = new Set([codes[codes.length - 1], DEFAULT_ACCOUNT_MAPPINGS[EXCHANGE_LOSS]]);
  const generalId = chart.find(account => account.level === 'general' && account.code === OTHER_INCOME_GENERAL)?.id;
  return row => {
    if (ofSales.has(row.code)) return false;
    if (row.accountType === 'expense' || row.accountType === 'cost_of_sales') return losses.has(row.code);
    return row.accountType === 'revenue'
      && (income.has(row.code) || (row.parentId ? row.parentId === generalId : row.code.startsWith(OTHER_INCOME_GENERAL)));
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
  const cost = section(row => row.accountType === 'cost_of_sales' && !isOther(row), 'cost');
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
