import { and, asc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { orm } from '../../../db/drizzle.js';
import { accounts, journalVoucherItems, journalVouchers } from '../../../db/schema.js';
import {
  COST_CENTER_ROWS_LIMIT, GENERAL_COST_CENTER, type CostCenterKind, type CostCenterLine, type CostCenterReport, type CostCenterRows, type CostCenterRowsChoice,
} from '../../../lib/accounting/costCenters.js';
import { BUDGET_MONTHS } from '../../../lib/accounting/budget.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { monthsOfYear } from '../budget/budget.service.js';
import { bucketIndexSql, countedRowsCondition, netDebitSql } from '../budget/budgetActuals.js';
import { readExpenseKinds } from '../budget/expenseKinds.js';
import { readUncountedDrafts } from '../uncountedDrafts.js';
import { voucherItemReportAmountSql } from '../voucherItemAmount.js';
import { isReversalReference } from '../../../lib/accounting/voucherSource.js';
import { listCostCenters } from './costCenter.service.js';

/**
 * v12: what each part of the business cost in each month of a year, from the same voucher rows as the expenses of the budget,
 * so both end in the same sum. A row without a centre is «عمومی».
 */
export async function costCenterReport(year: number, { includeDrafts }: { includeDrafts: boolean }): Promise<CostCenterReport> {
  const months = monthsOfYear(year);
  const chart = await readExpenseKinds();
  const bucket = bucketIndexSql(months);
  const [known, drafts, rows] = await Promise.all([
    listCostCenters(),
    readUncountedDrafts({ startDate: months[0].from, endDate: months[BUDGET_MONTHS - 1].to, includeDrafts }),
    chart.expenseAccountIds.length === 0 ? [] : orm.select({
      centerId: journalVoucherItems.costCenterId, accountId: journalVoucherItems.accountId, bucket: bucket.as('bucket'), net: netDebitSql,
    })
      .from(journalVoucherItems)
      .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
      .where(countedRowsCondition(chart.expenseAccountIds, months, includeDrafts))
      .groupBy(journalVoucherItems.costCenterId, journalVoucherItems.accountId, sql`3`),
  ]);

  const byCenter = new Map<number | null, Map<number, FinancialDecimal[]>>();
  for (const row of rows) {
    const kind = chart.kindOf(row.accountId);
    if (!kind) continue;
    const kinds = byCenter.get(row.centerId) ?? new Map<number, FinancialDecimal[]>();
    const amounts = kinds.get(kind.id) ?? months.map(() => fin(0));
    amounts[row.bucket] = amounts[row.bucket].add(row.net);
    kinds.set(kind.id, amounts);
    byCenter.set(row.centerId, kinds);
  }
  const lineOf = (id: number | null, name: string, isActive: boolean): CostCenterLine => {
    const held = byCenter.get(id);
    const kinds: CostCenterKind[] = chart.kinds.flatMap(account => {
      const amounts = held?.get(account.id);
      return amounts ? [{ accountId: account.id, code: account.code, name: account.name, months: amounts.map(amount => amount.round(4).toString()) }] : [];
    });
    const sums = months.map((_, index) => kinds.reduce((sum, kind) => sum.add(kind.months[index]), fin(0)).toString());
    return { id, name, isActive, months: sums, kinds };
  };
  const centers = known.map(center => lineOf(center.id, center.name, center.isActive)).filter(line => line.isActive || line.kinds.length > 0);
  return { year, includeDrafts, drafts, centers: [...centers, lineOf(null, GENERAL_COST_CENTER, true)] };
}

const rowAmountSql: SQL<string> = sql<string>`(${voucherItemReportAmountSql(journalVoucherItems.debit)} - ${voucherItemReportAmountSql(journalVoucherItems.credit)})`;

/** the voucher rows behind one figure of the report, a page of them in the order of their days */
export async function costCenterRows(choice: CostCenterRowsChoice): Promise<CostCenterRows> {
  const year = monthsOfYear(choice.year);
  const months = choice.month === null ? year : [year[choice.month - 1]];
  const chart = await readExpenseKinds();
  const accountIds = chart.expenseAccountIds.filter(id => choice.accountId === null || chart.kindOf(id)?.id === choice.accountId);
  if (accountIds.length === 0) return { rows: [], total: 0, amount: '0' };
  const where = and(
    countedRowsCondition(accountIds, months, choice.includeDrafts),
    choice.centerId === null ? isNull(journalVoucherItems.costCenterId) : eq(journalVoucherItems.costCenterId, choice.centerId),
  );
  const [[sums], rows] = await Promise.all([
    orm.select({ total: sql<number>`COUNT(*)::int`, amount: netDebitSql })
      .from(journalVoucherItems).innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId)).where(where),
    orm.select({
      id: journalVoucherItems.id, voucherId: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber, voucherStatus: journalVouchers.status,
      date: journalVouchers.date, accountCode: accounts.code, accountName: accounts.name,
      description: sql<string>`COALESCE(NULLIF(${journalVoucherItems.description}, ''), ${journalVouchers.description})`,
      amount: sql<string>`${rowAmountSql}::text`, costCenterId: journalVoucherItems.costCenterId, referenceNumber: journalVouchers.referenceNumber,
    })
      .from(journalVoucherItems)
      .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
      .innerJoin(accounts, eq(accounts.id, journalVoucherItems.accountId))
      .where(where)
      .orderBy(asc(journalVouchers.date), asc(journalVouchers.voucherNumber), asc(journalVoucherItems.id))
      .limit(COST_CENTER_ROWS_LIMIT).offset((choice.page - 1) * COST_CENTER_ROWS_LIMIT),
  ]);
  return {
    rows: rows.map(({ referenceNumber, ...row }) => ({
      ...row, voucherStatus: row.voucherStatus ?? 'draft', amount: fin(row.amount).round(4).toString(), follows: isReversalReference(referenceNumber),
    })),
    total: sums?.total ?? 0,
    amount: fin(sums?.amount).round(4).toString(),
  };
}
