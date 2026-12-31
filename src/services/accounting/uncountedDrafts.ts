import { and, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import type { UncountedDrafts } from '../../lib/accounting/uncountedDrafts.js';
import { toStorageDate } from '../../utils/calendarDate.js';
import { isAllCurrenciesView, voucherHasCurrencyCondition, voucherHasRowCondition, voucherItemCurrencyCondition, voucherItemReportAmountSql } from './voucherItemAmount.js';

/**
 * v12: the draft vouchers a report of the general ledger leaves out. Trial balance, income statement, balance sheet, ratios
 * and the accounting overview count approved and permanent vouchers only (`reportedVoucherStatusSql`) and automatic vouchers
 * stay drafts until the accountant approves them, so each says how many vouchers of its own range still wait and their amount.
 *
 * - The range is the days whose vouchers the report would count: a report that adds up from the beginning of the books
 *   (trial balance with its opening columns, balance sheet, ratios) has no start.
 * - The conditions are those of the voucher list (`VoucherService.getJournalVouchers`), so the list behind the notice holds
 *   the same vouchers; a draft without rows counts too, as it waits in that list. In the view of one currency only drafts
 *   with a row in it count.
 * - The amount of a voucher is the larger of its two sides: the same in a balanced voucher, and in the view of one currency
 *   the side that currency is on (a payment from a euro account may hold its euros on the credit side only).
 * - A year-end closing voucher is never a draft.
 * - `includeDrafts`: the report was read with its drafts («با پیش‌نویس‌ها»), so the same vouchers are the ones it does hold.
 * - `rows`: a report of some rows (the account card, the project report) names only the drafts with such a row, and those rows' amount.
 */
export async function readUncountedDrafts(
  params: { startDate?: string; endDate?: string; currency?: string; includeDrafts?: boolean; rows?: { of: NonNullable<UncountedDrafts['rowsOf']>; condition: SQL } } = {},
): Promise<UncountedDrafts> {
  const startDate = toStorageDate(params.startDate) || '';
  const endDate = toStorageDate(params.endDate) || '';
  const sideOf = (column: typeof journalVoucherItems.debit | typeof journalVoucherItems.credit) =>
    sql`COALESCE(SUM(${voucherItemReportAmountSql(column, params.currency)}), 0)`;
  const drafts = orm.select({ amount: sql<string>`GREATEST(${sideOf(journalVoucherItems.debit)}, ${sideOf(journalVoucherItems.credit)})`.as('amount') })
    .from(journalVouchers)
    .leftJoin(journalVoucherItems, and(
      eq(journalVoucherItems.voucherId, journalVouchers.id), eq(journalVoucherItems.isDeleted, 0), voucherItemCurrencyCondition(params.currency),
      params.rows?.condition,
    ))
    .where(and(
      eq(journalVouchers.isDeleted, 0),
      eq(journalVouchers.status, 'draft'),
      startDate ? gte(journalVouchers.date, startDate) : undefined,
      endDate ? lte(journalVouchers.date, endDate) : undefined,
      // one and the same row of the voucher: of the report's rows, and in its currency
      params.rows
        ? voucherHasRowCondition(and(params.rows.condition, voucherItemCurrencyCondition(params.currency))!)
        : voucherHasCurrencyCondition(params.currency),
    ))
    .groupBy(journalVouchers.id)
    .as('drafts');
  const [sums] = await orm.select({
    count: sql<number>`COUNT(*)::int`,
    amount: sql<string>`COALESCE(SUM(${drafts.amount}), 0)::text`,
  }).from(drafts);
  const onlyCurrency = isAllCurrenciesView(params.currency) ? '' : String(params.currency).toUpperCase();
  return {
    count: sums?.count ?? 0,
    amount: fin(sums?.amount).round(4).toString(),
    currency: onlyCurrency || 'IRR',
    onlyCurrency,
    startDate,
    endDate,
    ...(params.includeDrafts ? { counted: true } : {}),
    ...(params.rows ? { rowsOf: params.rows.of } : {}),
  };
}
