import { and, eq, gt, sql } from 'drizzle-orm';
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
import { countedVouchers, type VoucherChoice } from './countedVouchers.js';
import { voucherItemCurrencyCondition, voucherItemCurrencySql, voucherItemReportAmountSql } from './voucherItemAmount.js';

/**
 * v12: the amounts behind «نسبت‌ها و سلامت مالی» (`financialRatiosOf` makes the ratios of them).
 *
 * - A kind of accounts below is a standard account of the chart (a general one, for the prepayments to suppliers a
 *   subsidiary one) with everything under it, and the mapped accounts
 *   (`AccountMappingService.resolveAccount`) with everything under them, wherever they stand. The closer one decides: a
 *   cheque account mapped to an account under the customers' group is a cheque account and its neighbours stay customers.
 *   So the amounts are summed by account, at the level the vouchers name it, not from the rows of the balance sheet.
 * - Received cheques are not cash until they clear; they stand with the receivables.
 * - The income figures are of the days since the last closed year (`readRatioPeriod`), so the days of stock use those days.
 */

type AccountKind = 'cash' | 'cheques' | 'receivables' | 'inventory' | 'prepayments' | 'payables';

/** of two kinds mapped to one account the first here takes it */
const KINDS: ReadonlyArray<{ kind: AccountKind; codes: readonly string[]; mapped: readonly AccountMappingKey[] }> = [
  { kind: 'cash', codes: ['10'], mapped: [] },
  { kind: 'receivables', codes: ['12'], mapped: ['tradeReceivablesAccountCode'] },
  { kind: 'cheques', codes: ['11'], mapped: ['chequeReceivableAccountCode', 'chequeInCollectionAccountCode', 'chequeProtestAccountCode'] },
  { kind: 'inventory', codes: ['14'], mapped: ['inventoryRawMaterialsCode', 'workInProgressCode', 'inventoryFinishedGoodsCode'] },
  { kind: 'prepayments', codes: ['1302'], mapped: [] },
  { kind: 'payables', codes: ['30', '31'], mapped: ['tradePayablesAccountCode', 'chequePayableAccountCode'] },
];

interface AccountPlace {
  kind: AccountKind;
  /** in the balance sheet's current assets: its subsidiary account is an asset with a code of group 1 (`getBalanceSheet`) */
  isCurrentAsset: boolean;
}

/** the place of every account of the chart that has a kind, by id */
async function accountPlaces(): Promise<Map<number, AccountPlace>> {
  const standard = new Map(KINDS.flatMap(({ kind, codes }) => codes.map(code => [code, kind] as const)));
  const concepts = KINDS.flatMap(({ kind, mapped }) => mapped.map(key => ({ kind, key })));
  const [chart, mappedAccounts] = await Promise.all([
    ChartOfAccountsService.getAllAccounts(), AccountMappingService.resolveAccounts(concepts.map(({ key }) => key)),
  ]);
  const mapped = new Map<number, AccountKind>();
  mappedAccounts.forEach((account, i) => {
    if (account && !mapped.has(account.id)) mapped.set(account.id, concepts[i].kind);
  });

  const accountOf = new Map(chart.map(account => [account.id, account]));
  const places = new Map<number, AccountPlace>();
  for (const account of chart) {
    const line: typeof chart = [];
    for (let above: typeof account | undefined = account; above && !line.includes(above); above = above.parentId ? accountOf.get(above.parentId) : undefined) line.push(above);
    const top = line[line.length - 1];
    const own = line.map(a => mapped.get(a.id) ?? (a.level === 'general' || a.level === 'subsidiary' ? standard.get(a.code) : undefined)).find(kind => kind !== undefined);
    // an account without a parent belongs to the general account its code begins with
    const kind = own ?? (line.every(a => a.level !== 'general' && a.level !== 'group') ? standard.get(top.code.slice(0, 2)) : undefined);
    const row = line.find(a => a.level === 'subsidiary');
    if (kind) places.set(account.id, { kind, isCurrentAsset: row?.accountType === 'asset' && row.code.startsWith('1') });
  }
  return places;
}

export interface RatiosParams extends VoucherChoice { asOfDate?: string; currency?: string }

/** debit less credit of every account of a kind up to the day, in the view of the report, by the rules of the trial balance */
async function readAssetAmounts(places: Map<number, AccountPlace>, params: RatiosParams) {
  const rows = await orm.select({
    accountId: journalVoucherItems.accountId,
    balance: sql<string>`COALESCE(SUM(${voucherItemReportAmountSql(journalVoucherItems.debit, params.currency)} - ${voucherItemReportAmountSql(journalVoucherItems.credit, params.currency)}), 0)::text`,
  })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(eq(journalVoucherItems.isDeleted, 0), countedVouchers(params.asOfDate, params), voucherItemCurrencyCondition(params.currency)))
    .groupBy(journalVoucherItems.accountId);
  const sumOf = (belongs: (place: AccountPlace) => boolean) => FinancialMath.sum(rows
    .filter(row => { const place = places.get(Number(row.accountId)); return place !== undefined && belongs(place); })
    .map(row => row.balance));
  return {
    cash: sumOf(place => place.kind === 'cash'),
    cheques: sumOf(place => place.kind === 'cheques'),
    receivables: sumOf(place => place.kind === 'receivables'),
    inventory: sumOf(place => place.kind === 'inventory'),
    // current assets that turn into money late or not at all
    slow: sumOf(place => (place.kind === 'inventory' || place.kind === 'prepayments') && place.isCurrentAsset),
  };
}

/**
 * what each currency holds and owes up to the day; a currency with nothing left is not listed. The vouchers that close the
 * year of the day itself never count here: they are written in rials, so they would empty the rials and leave the euros.
 */
async function readCurrencyBalances(places: Map<number, AccountPlace>, asOfDate: string | undefined, includeDrafts: boolean | undefined): Promise<CurrencyBalances[]> {
  const rows = await orm.select({
    currency: voucherItemCurrencySql,
    accountId: journalVoucherItems.accountId,
    balance: sql<string>`COALESCE(SUM(${journalVoucherItems.debit} - ${journalVoucherItems.credit}), 0)::text`,
  })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(eq(journalVoucherItems.isDeleted, 0), countedVouchers(asOfDate, { includeDrafts })))
    .groupBy(voucherItemCurrencySql, journalVoucherItems.accountId);

  const totals = new Map<string, { cash: string[]; receivables: string[]; payables: string[] }>();
  for (const row of rows) {
    const kind = places.get(Number(row.accountId))?.kind;
    if (!kind || kind === 'inventory' || kind === 'prepayments') continue;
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

/** the days the income figures of the ratios are of, both ends counted */
export interface RatioPeriod {
  startDate: string | null;
  endDate: string;
  days: number;
}

/**
 * Closing a year takes its income out of the temporary accounts, so the income figures start at the first counted voucher
 * after the last closed year. They end at the day of the report, and at today for a later one: days that have not come yet
 * would lengthen the days of stock.
 */
export async function readRatioPeriod(params: Pick<RatiosParams, 'asOfDate' | keyof VoucherChoice>): Promise<RatioPeriod> {
  const today = await businessTodayIsoDate();
  const asOfDate = toStorageDate(params.asOfDate) || today;
  const endDate = asOfDate < today ? asOfDate : today;
  const closed = await orm.select({ year: fiscalPeriods.fiscalYear }).from(fiscalPeriods).where(eq(fiscalPeriods.status, 'closed'));
  const lastClosedDay = closed
    .map(({ year }) => jalaliYearBounds(year)?.lastDay ?? '')
    .filter(day => day && (day < endDate || (day === endDate && (params.includeClosing || !params.asOfDate))))
    .reduce((latest, day) => (day > latest ? day : latest), '');
  const [first] = await orm.select({ day: sql<string | null>`MIN(${journalVouchers.date})` })
    .from(journalVouchers)
    .where(and(countedVouchers(endDate, params), lastClosedDay ? gt(journalVouchers.date, lastClosedDay) : undefined));
  const startDate = toStorageDate(first?.day) || null;
  const days = startDate ? Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000) + 1 : 0;
  return { startDate, endDate, days };
}

/** `income` is of `period`; null when no counted voucher is in it */
export async function buildFinancialRatios(
  params: RatiosParams,
  period: RatioPeriod,
  balanceSheet: BalanceSheetReport,
  income: IncomeStatementReport | null,
): Promise<FinancialRatiosReport> {
  const asOfDate = toStorageDate(params.asOfDate) || undefined;
  const places = await accountPlaces();
  const [amounts, currencyBalances] = await Promise.all([readAssetAmounts(places, { ...params, asOfDate }), readCurrencyBalances(places, asOfDate, params.includeDrafts)]);

  return {
    asOfDate: params.asOfDate,
    currency: params.currency,
    periodStart: period.startDate,
    periodEnd: period.endDate,
    ...financialRatiosOf({
      totalCurrentAssets: balanceSheet.totalCurrentAssets,
      totalNonCurrentAssets: balanceSheet.totalNonCurrentAssets,
      // a prepayment to a supplier comes back as goods, not as money, so it leaves the quick assets with the stock, also the
      // one that stands on the debtor side of the payables account
      quickAssets: fin(balanceSheet.totalCurrentAssets).subtract(amounts.slow).subtract(balanceSheet.supplierAdvances).toNumber(),
      totalCurrentLiabilities: balanceSheet.totalCurrentLiabilities,
      totalEquity: fin(balanceSheet.totalEquity).add(balanceSheet.netProfitPeriod).toNumber(),
      totalRevenue: income?.totalRevenue ?? 0,
      totalCostOfSales: income?.totalCostOfSales ?? 0,
      grossProfit: income?.grossProfit ?? 0,
      operatingProfit: income?.operatingProfit ?? 0,
      netProfit: income?.netProfit ?? 0,
      cashAndBankBalance: amounts.cash.toNumber(),
      chequesReceivableBalance: amounts.cheques.toNumber(),
      // what customers paid ahead is a debt of ours and stands with the liabilities (`getBalanceSheet`)
      receivablesBalance: amounts.receivables.add(balanceSheet.customerAdvances).toNumber(),
      inventoryBalance: amounts.inventory.toNumber(),
    }, period.days),
    currencyBalances,
  };
}
