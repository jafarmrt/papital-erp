import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { accounts, journalVoucherItems, journalVouchers, pieceworkLogs } from '../../db/schema.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { ProductionCostKind } from '../../lib/reports/productionCostReport.js';
import type { PeriodBucket, ReportRange } from '../../lib/reports/reportPeriods.js';
import { AccountMappingService } from '../accounting/accountMapping.service.js';
import { CORRECTION_MODULES, PRICE_SHARE_REFERENCE_PREFIX } from '../accounting/priceShareVoucher.js';
import { countedVoucherStatusSql, voucherItemReportAmountSql } from '../accounting/voucherItemAmount.js';
import { workLogFreeOfLivePayroll } from '../piecework/workLogPayrollLink.js';
import { voucherChainCte } from '../reports/voucherChain.js';

/**
 * v12: what «هزینهٔ تولید در برابر بهای محصول» reads; nothing here writes. The figures are the rows of the general ledger, by the
 * counting rule of the financial reports (`countedVoucherStatusSql`), so they are those of the income statement and of the
 * account of the work in progress, only sorted by what each row came from.
 */

export interface ProductionAccounts {
  /** the work in progress of the projects */
  wip: Set<number>;
  wages: Set<number>;
  waste: Set<number>;
  /** the work in progress and every account the cost of production is booked on */
  production: Set<number>;
  /** the other expense accounts */
  outside: Set<number>;
  names: Map<number, { code: string; name: string }>;
}

/**
 * The production accounts: the work in progress, the accounts mapped to the wages of production, the consumption without a
 * project, the cost variance and the waste, and every other account of the type «بهای تمام‌شده» but that of the goods sold.
 * The account of the fixed salaries counts by its type alone: a shop that books them as a general expense keeps them out.
 */
export async function readProductionAccounts(): Promise<ProductionAccounts> {
  const [chart, [wip, wages, consumption, variance, waste, sold, exchangeLoss]] = await Promise.all([
    orm.select({ id: accounts.id, parentId: accounts.parentId, code: accounts.code, name: accounts.name, type: accounts.accountType }).from(accounts),
    AccountMappingService.resolveAccounts([
      'workInProgressCode', 'directProductionWagesAccountCode', 'unassignedConsumptionAccountCode', 'productionVarianceAccountCode',
      'wasteExpenseAccountCode', 'costOfGoodsSoldCode', 'fxLossAccountCode',
    ]),
  ]);
  /** the account and all below it */
  const subtree = (root: { id: number } | null): Set<number> => {
    const found = new Set<number>(root ? [root.id] : []);
    for (const id of found) for (const account of chart) if (account.parentId === id) found.add(account.id);
    return found;
  };
  const [wipIds, wageIds, wasteIds] = [subtree(wip), subtree(wages), subtree(waste)];
  const mapped = new Set([...wipIds, ...wageIds, ...wasteIds, ...subtree(consumption), ...subtree(variance)]);
  const apart = new Set([...subtree(sold), ...subtree(exchangeLoss)]);
  const production = new Set([...mapped, ...chart.filter(account => account.type === 'cost_of_sales' && !apart.has(account.id)).map(account => account.id)]);
  return {
    wip: wipIds,
    wages: wageIds,
    waste: wasteIds,
    production,
    outside: new Set(chart.filter(account => account.type === 'expense' && !production.has(account.id) && !apart.has(account.id)).map(account => account.id)),
    names: new Map(chart.map(account => [account.id, { code: account.code, name: account.name }])),
  };
}

/** an ISO day as it is; only another text goes through `erp_text_date_to_iso`, a PL/pgSQL call per row (`agingReportQuery`) */
const isoDay = (column: SQL): SQL => sql`(CASE WHEN ${column} ~ '^(19|20|21)[0-9]{2}-[0-9]{2}-[0-9]{2}$' THEN ${column}
  ELSE COALESCE(erp_text_date_to_iso(${column}), ${column}) END)`;

const monthsCte = (months: readonly PeriodBucket[]): SQL =>
  sql`months (key, from_day, to_day) AS (VALUES ${sql.join(months.map(month => sql`(${month.key}::text, ${month.from}::text, ${month.to}::text)`), sql`, `)})`;

const idsOf = (ids: Set<number>): SQL => (ids.size === 0 ? sql`(NULL)` : sql`(${sql.join([...ids].map(id => sql`${id}`), sql`, `)})`);
const textsOf = (values: readonly string[]): SQL => sql.join(values.map(value => sql`${value}`), sql`, `);

/** a voucher of opening or closing the books brings balances and no cost of the month */
export const notOpeningOrClosing = sql`(COALESCE(${journalVouchers.voucherType}, '') NOT IN ('opening', 'closing') AND ${journalVouchers.sourceFiscalYear} IS NULL)`;

export interface ProductionLedgerRow {
  month: string;
  accountId: number;
  kind: ProductionCostKind | 'products';
  /** debit less credit, in rials */
  amount: FinancialDecimal;
}

/**
 * The rows on the production accounts and on the other expense accounts, summed by month, account and what the voucher came
 * from. A voucher and its reversal are of one source, each on its own day. The rows of a sale never count, whatever account
 * they stand on. Of a conversion only the extra cost stands on such an account, so only that is its product.
 */
export async function readProductionLedger(range: ReportRange, months: readonly PeriodBucket[], chart: ProductionAccounts, includeDrafts: boolean): Promise<ProductionLedgerRow[]> {
  const ids = [...chart.production, ...chart.outside];
  if (ids.length === 0) return [];
  const day = isoDay(sql`${journalVouchers.date}`);
  const rows = orm.select({
    voucherId: sql<number>`${journalVouchers.id}`.as('voucher_id'),
    accountId: sql<number>`${journalVoucherItems.accountId}`.as('account_id'),
    day: sql<string>`${day}`.as('day'),
    amount: sql<string>`(${voucherItemReportAmountSql(journalVoucherItems.debit)} - ${voucherItemReportAmountSql(journalVoucherItems.credit)})`.as('amount'),
  })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(
      eq(journalVoucherItems.isDeleted, 0), eq(journalVouchers.isDeleted, 0), countedVoucherStatusSql(includeDrafts),
      inArray(journalVoucherItems.accountId, ids), notOpeningOrClosing,
      sql`${day} BETWEEN ${range.from} AND ${range.to}`,
    ));
  const res = await orm.execute(sql`WITH RECURSIVE ledger_rows AS (${rows}),
    ${monthsCte(months)},
    ${voucherChainCte(sql`chain`, sql`SELECT voucher_id FROM ledger_rows`)},
    roots AS (SELECT DISTINCT ON (voucher_id) voucher_id, cur_id AS root_id FROM chain ORDER BY voucher_id, depth DESC),
    sources AS (
      SELECT r.voucher_id,
             CASE WHEN v.voucher_type IN ('opening', 'closing') OR v.source_fiscal_year IS NOT NULL OR d.type IN ('invoice', 'proforma', 'return') THEN 'none'
                  WHEN d.type IN ('production_receipt', 'conversion') THEN 'products'
                  WHEN d.type = 'waste' THEN 'waste'
                  WHEN d.type = 'remittance' OR v.source_bom_allocation_id IS NOT NULL THEN 'materials'
                  WHEN v.reference_module IN (${textsOf(CORRECTION_MODULES)})
                    OR (v.reference_module = 'inventory' AND v.reference_number LIKE ${`${PRICE_SHARE_REFERENCE_PREFIX}%`}) THEN 'correction'
                  WHEN v.source_payroll_id IS NOT NULL THEN 'payroll'
                  ELSE 'other' END AS source
        FROM roots r
        JOIN journal_vouchers v ON v.id = r.root_id
        LEFT JOIN documents d ON d.id = v.source_document_id)
    SELECT m.key AS month, l.account_id,
           CASE s.source WHEN 'payroll' THEN CASE WHEN l.account_id IN ${idsOf(chart.wages)} THEN 'wages' ELSE 'salaries' END
                         WHEN 'correction' THEN CASE WHEN l.account_id IN ${idsOf(chart.waste)} THEN 'waste' ELSE 'materials' END
                         ELSE s.source END AS kind,
           SUM(l.amount)::text AS amount
      FROM ledger_rows l
      JOIN sources s ON s.voucher_id = l.voucher_id
      JOIN months m ON l.day BETWEEN m.from_day AND m.to_day
     WHERE s.source <> 'none'
     GROUP BY 1, 2, 3`);
  return (res.rows as Array<Record<string, unknown>>).map(row => ({
    month: String(row.month),
    accountId: Number(row.account_id),
    kind: String(row.kind) as ProductionLedgerRow['kind'],
    amount: fin(String(row.amount ?? '0')),
  }));
}

/** the piecework of each month that no live payslip holds, by the day of the work; totals alone, so no one's wage can be read from them */
export async function readUnissuedWork(range: ReportRange, months: readonly PeriodBucket[]): Promise<Map<string, FinancialDecimal>> {
  const logs = orm.select({
    day: sql<string>`${isoDay(sql`COALESCE(NULLIF(${pieceworkLogs.dateIso}, ''), ${pieceworkLogs.date})`)}`.as('day'),
    amount: sql<string>`${pieceworkLogs.totalAmount}`.as('amount'),
  }).from(pieceworkLogs).where(and(eq(pieceworkLogs.isDeleted, 0), workLogFreeOfLivePayroll()));
  const res = await orm.execute(sql`WITH logs AS (${logs}), ${monthsCte(months)}
    SELECT m.key AS month, SUM(l.amount)::text AS amount
      FROM logs l JOIN months m ON l.day BETWEEN m.from_day AND m.to_day
     WHERE l.day BETWEEN ${range.from} AND ${range.to}
     GROUP BY 1`);
  return new Map((res.rows as Array<Record<string, unknown>>).map(row => [String(row.month), fin(String(row.amount ?? '0'))]));
}
