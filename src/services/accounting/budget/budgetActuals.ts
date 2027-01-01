import { and, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { orm } from '../../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../../db/schema.js';
import { fin } from '../../../lib/financialDecimal.js';
import type { PeriodBucket } from '../../../lib/reports/reportPeriods.js';
import { purchaseReport } from '../../reports/purchaseReport.service.js';
import { countedVoucherStatusSql, voucherItemReportAmountSql } from '../voucherItemAmount.js';
import { yearEndClosingVoucherSql } from '../yearEndClosingVouchers.js';
import type { ExpenseKinds } from './expenseKinds.js';

/**
 * v12: what really happened in each month, for the budget and the cost centres. The figures are those of the income statement
 * of the same month: every row in rials at its own rate, no year-end closing voucher, drafts only when asked for. The goods
 * bought come from the purchase report, which reads the receipts, so a draft voucher makes no difference to them.
 */

const MONEY_SCALE = 4;

/** the month of a voucher as its place in `buckets`, which follow each other without a gap */
export function bucketIndexSql(buckets: readonly PeriodBucket[]): SQL<number> {
  const cases = buckets.map((bucket, index) => sql`WHEN ${journalVouchers.date} <= ${bucket.to} THEN ${index}::int`);
  return sql<number>`(CASE ${sql.join(cases, sql` `)} END)`;
}

/** the live voucher rows of these accounts in the whole of `buckets` that the report counts */
export function countedRowsCondition(accountIds: number[], buckets: readonly PeriodBucket[], includeDrafts: boolean): SQL {
  return and(
    eq(journalVouchers.isDeleted, 0),
    eq(journalVoucherItems.isDeleted, 0),
    countedVoucherStatusSql(includeDrafts),
    sql`NOT ${yearEndClosingVoucherSql}`,
    gte(journalVouchers.date, buckets[0].from),
    lte(journalVouchers.date, buckets[buckets.length - 1].to),
    inArray(journalVoucherItems.accountId, accountIds),
  )!;
}

/** debit less credit, in rials */
export const netDebitSql = sql<string>`COALESCE(SUM(${voucherItemReportAmountSql(journalVoucherItems.debit)} - ${voucherItemReportAmountSql(journalVoucherItems.credit)}), 0)::text`;

export interface MonthlyActuals {
  /** one amount per bucket: net of returns and discounts */
  sales: string[];
  /** by the id of the kind of expense; a kind without a row in the books is missing */
  expenses: Map<number, string[]>;
}

export async function readMonthlyActuals(chart: ExpenseKinds, buckets: readonly PeriodBucket[], includeDrafts: boolean): Promise<MonthlyActuals> {
  const accountIds = [...chart.salesAccountIds, ...chart.expenseAccountIds];
  const empty = () => buckets.map(() => fin(0));
  const sales = empty();
  const expenses = new Map<number, ReturnType<typeof empty>>();
  if (accountIds.length > 0) {
    const bucket = bucketIndexSql(buckets);
    const rows = await orm.select({ accountId: journalVoucherItems.accountId, bucket: bucket.as('bucket'), net: netDebitSql })
      .from(journalVoucherItems)
      .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
      .where(countedRowsCondition(accountIds, buckets, includeDrafts))
      .groupBy(journalVoucherItems.accountId, sql`2`);
    for (const row of rows) {
      const kind = chart.kindOf(row.accountId);
      if (!kind) {
        sales[row.bucket] = sales[row.bucket].subtract(row.net);
        continue;
      }
      const months = expenses.get(kind.id) ?? empty();
      months[row.bucket] = months[row.bucket].add(row.net);
      expenses.set(kind.id, months);
    }
  }
  const text = (months: ReturnType<typeof empty>) => months.map(amount => amount.round(MONEY_SCALE).toString());
  return { sales: text(sales), expenses: new Map([...expenses].map(([id, months]) => [id, text(months)])) };
}

/** the goods and materials bought in each month, less what went back, and the foreign purchases no rial figure can hold */
export async function readMonthlyPurchases(buckets: readonly PeriodBucket[]): Promise<{ amounts: string[]; unconverted: number }> {
  const report = await purchaseReport({
    from: buckets[0].from, to: buckets[buckets.length - 1].to, groupBy: 'period', period: 'month', currency: 'all', compare: 'none', page: 1, limit: buckets.length,
  }, { ledger: false, voidedLimit: 0 });
  const byMonth = new Map(report.rows.map(row => [row.group.key, row.net]));
  return { amounts: buckets.map(bucket => byMonth.get(bucket.key) ?? '0'), unconverted: report.unconvertedDocuments };
}
