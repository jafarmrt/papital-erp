import { and, eq, gt, lte, not, sql, type SQL } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { fiscalPeriods, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { fin, FinancialMath } from '../../lib/financialDecimal.js';
import type { AccountMappingKey } from '../../lib/accounting/accountMappingConcepts.js';
import { financialRatiosOf, type CurrencyBalances, type FinancialRatiosReport } from '../../lib/accounting/financialRatios.js';
import type { BalanceSheetReport, IncomeStatementReport } from '../../lib/accounting/financialStatements.js';
import { jalaliYearBounds, toStorageDate } from '../../utils/calendarDate.js';
import { AccountMappingService } from './accountMapping.service.js';
import { ChartOfAccountsService } from './chartOfAccounts.service.js';
import { reportedVoucherStatusSql, voucherItemCurrencySql } from './voucherItemAmount.js';
import { yearEndClosingCutoff, yearEndClosingVoucherSql } from './yearEndClosingVouchers.js';

/**
 * v12: the amounts behind «نسبت‌ها و سلامت مالی» (`financialRatiosOf` makes the ratios of them).
 *
 * - The kinds of accounts below are whole general accounts of the chart: the standard one and the one each mapped account
 *   (`AccountMappingService`) sits under, so all three stock accounts and every customers' account count. An account counts in
 *   the first kind that holds it.
 * - Received cheques are not cash until they clear; they stand with the receivables.
 * - The income figures are of the days since the last closed year, so the days of stock use that many days.
 */

type AccountKind = 'cash' | 'cheques' | 'receivables' | 'inventory' | 'payables';

const KINDS: ReadonlyArray<{ kind: AccountKind; generalCodes: readonly string[]; mapped: readonly AccountMappingKey[] }> = [
  { kind: 'cash', generalCodes: ['10'], mapped: [] },
  { kind: 'cheques', generalCodes: ['11'], mapped: ['chequeReceivableAccountCode', 'chequeInCollectionAccountCode', 'chequeProtestAccountCode'] },
  { kind: 'inventory', generalCodes: ['14'], mapped: ['inventoryRawMaterialsCode', 'workInProgressCode', 'inventoryFinishedGoodsCode'] },
  { kind: 'receivables', generalCodes: ['12'], mapped: ['tradeReceivablesAccountCode'] },
  { kind: 'payables', generalCodes: ['30', '31'], mapped: ['tradePayablesAccountCode', 'chequePayableAccountCode'] },
];

/** the kind of every account of the chart that has one, by id and by code */
async function accountKinds(): Promise<{ byId: Map<number, AccountKind>; byCode: Map<string, AccountKind> }> {
  const [chart, mappings] = await Promise.all([ChartOfAccountsService.getAllAccounts(), AccountMappingService.getMappings()]);
  const accountOf = new Map(chart.map(account => [account.id, account]));
  const byAccountCode = new Map(chart.map(account => [account.code, account]));
  /** the general account above an account (itself, for a general account) */
  const generalCodeOf = (code: string | undefined): string | undefined => {
    let account = code ? byAccountCode.get(code) : undefined;
    const climbed = new Set<number>();
    while (account && account.level !== 'general' && account.parentId && !climbed.has(account.id)) {
      climbed.add(account.id);
      account = accountOf.get(account.parentId);
    }
    return account?.level === 'general' ? account.code : undefined;
  };
  const kindOfGeneral = new Map<string, AccountKind>();
  for (const { kind, generalCodes, mapped } of KINDS) {
    for (const code of [...generalCodes, ...mapped.map(key => generalCodeOf(mappings[key]))]) {
      if (code && !kindOfGeneral.has(code)) kindOfGeneral.set(code, kind);
    }
  }
  const byId = new Map<number, AccountKind>();
  const byCode = new Map<string, AccountKind>();
  for (const account of chart) {
    const kind = kindOfGeneral.get(generalCodeOf(account.code) ?? '');
    if (!kind) continue;
    byId.set(account.id, kind);
    byCode.set(account.code, kind);
  }
  return { byId, byCode };
}

/** the vouchers a balance «up to» a day counts, as the trial balance does */
function countedVouchers(asOfDate: string | undefined, includeClosing: boolean | undefined): SQL | undefined {
  const cutoff = yearEndClosingCutoff(includeClosing, asOfDate);
  return and(
    eq(journalVouchers.isDeleted, 0),
    reportedVoucherStatusSql,
    asOfDate ? lte(journalVouchers.date, asOfDate) : undefined,
    cutoff ? not(sql`(${yearEndClosingVoucherSql} AND ${journalVouchers.date} >= ${cutoff})`) : undefined,
  );
}

/** what each currency holds and owes up to the day; a currency with nothing left is not listed */
async function readCurrencyBalances(byId: Map<number, AccountKind>, asOfDate: string | undefined, includeClosing: boolean | undefined): Promise<CurrencyBalances[]> {
  const rows = await orm.select({
    currency: voucherItemCurrencySql,
    accountId: journalVoucherItems.accountId,
    balance: sql<string>`COALESCE(SUM(${journalVoucherItems.debit} - ${journalVoucherItems.credit}), 0)::text`,
  })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(eq(journalVoucherItems.isDeleted, 0), countedVouchers(asOfDate, includeClosing)))
    .groupBy(voucherItemCurrencySql, journalVoucherItems.accountId);

  const totals = new Map<string, { cash: string[]; receivables: string[]; payables: string[] }>();
  for (const row of rows) {
    const kind = byId.get(Number(row.accountId));
    if (!kind || kind === 'inventory') continue;
    const of = totals.get(row.currency) ?? { cash: [], receivables: [], payables: [] };
    of[kind === 'cheques' ? 'receivables' : kind].push(row.balance);
    totals.set(row.currency, of);
  }
  const rank = (currency: string) => (currency === 'IRR' ? '' : currency);
  return [...totals.entries()]
    .sort(([a], [b]) => rank(a).localeCompare(rank(b)))
    .map(([currency, of]) => ({ currency, cash: FinancialMath.sum(of.cash), receivables: FinancialMath.sum(of.receivables), payables: FinancialMath.sum(of.payables).negate() }))
    .filter(b => ![b.cash, b.receivables, b.payables].every(amount => amount.isZero()))
    .map(b => ({
      currency: b.currency,
      cash: b.cash.round(4).toString(),
      receivables: b.receivables.round(4).toString(),
      payables: b.payables.round(4).toString(),
      net: b.cash.add(b.receivables).subtract(b.payables).round(4).toString(),
    }));
}

/**
 * the days the income figures are of: closing a year takes its income out, so they start at the first counted voucher after
 * the last closed year the figures hold, and end at the day of the report (today without one)
 */
async function readPeriod(asOfDate: string | undefined, includeClosing: boolean | undefined): Promise<{ periodStart: string | null; periodDays: number }> {
  const end = asOfDate ?? await businessTodayIsoDate();
  const closed = await orm.select({ year: fiscalPeriods.fiscalYear }).from(fiscalPeriods).where(eq(fiscalPeriods.status, 'closed'));
  const lastClosedDay = closed
    .map(({ year }) => jalaliYearBounds(year)?.lastDay ?? '')
    .filter(day => day && (day < end || (day === end && (includeClosing || !asOfDate))))
    .reduce((latest, day) => (day > latest ? day : latest), '');
  const [first] = await orm.select({ day: sql<string | null>`MIN(${journalVouchers.date})` })
    .from(journalVouchers)
    .where(and(countedVouchers(end, includeClosing), lastClosedDay ? gt(journalVouchers.date, lastClosedDay) : undefined));
  const periodStart = toStorageDate(first?.day) || null;
  const periodDays = periodStart ? Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${periodStart}T00:00:00Z`)) / 86_400_000) + 1 : 0;
  return { periodStart, periodDays: Math.max(0, periodDays) };
}

export async function buildFinancialRatios(
  params: { asOfDate?: string; currency?: string; includeClosing?: boolean },
  balanceSheet: BalanceSheetReport,
  income: IncomeStatementReport,
): Promise<FinancialRatiosReport> {
  const asOfDate = toStorageDate(params.asOfDate) || undefined;
  const { byId, byCode } = await accountKinds();
  const [period, currencyBalances] = await Promise.all([readPeriod(asOfDate, params.includeClosing), readCurrencyBalances(byId, asOfDate, params.includeClosing)]);
  const sumOf = (kind: AccountKind): number => FinancialMath.sum(balanceSheet.currentAssets.filter(row => byCode.get(row.code) === kind).map(row => row.amount)).toNumber();

  return {
    asOfDate: params.asOfDate,
    currency: params.currency,
    periodStart: period.periodStart,
    ...financialRatiosOf({
      totalCurrentAssets: balanceSheet.totalCurrentAssets,
      totalNonCurrentAssets: balanceSheet.totalNonCurrentAssets,
      totalCurrentLiabilities: balanceSheet.totalCurrentLiabilities,
      totalEquity: fin(balanceSheet.totalEquity).add(balanceSheet.netProfitPeriod).toNumber(),
      totalRevenue: income.totalRevenue,
      totalCostOfSales: income.totalCostOfSales,
      grossProfit: income.grossProfit,
      operatingProfit: income.operatingProfit,
      netProfit: income.netProfit,
      cashAndBankBalance: sumOf('cash'),
      chequesReceivableBalance: sumOf('cheques'),
      receivablesBalance: sumOf('receivables'),
      inventoryBalance: sumOf('inventory'),
    }, period.periodDays),
    currencyBalances,
  };
}
