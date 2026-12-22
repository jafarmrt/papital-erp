import { and, eq, gte, isNotNull, lte, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import type { UncountedDrafts } from '../../lib/accounting/uncountedDrafts.js';
import { toStorageDate } from '../../utils/calendarDate.js';
import { isAllCurrenciesView, voucherItemCurrencyCondition, voucherItemReportAmountSql } from './voucherItemAmount.js';

/**
 * v12: the draft vouchers an accounting report leaves out. Every report counts approved and permanent vouchers only
 * (`reportedVoucherStatusSql`) and automatic vouchers stay drafts until the accountant approves them, so each report says
 * how many vouchers of its own range still wait and their amount.
 *
 * The range is the days whose vouchers the report would count: a report that adds up from the beginning of the books
 * (trial balance with its opening columns, balance sheet, ratios) has no start. The conditions are those of the voucher list
 * (`VoucherService.getJournalVouchers`), so the list behind the notice holds the same vouchers. In the view of one currency
 * only drafts with a row in that currency count, with that currency's amount. A year-end closing voucher is never a draft.
 */
export async function readUncountedDrafts(params: { startDate?: string; endDate?: string; currency?: string } = {}): Promise<UncountedDrafts> {
  const startDate = toStorageDate(params.startDate) || '';
  const endDate = toStorageDate(params.endDate) || '';
  const allCurrencies = isAllCurrenciesView(params.currency);
  const [sums] = await orm.select({
    count: sql<number>`COUNT(DISTINCT ${journalVouchers.id})::int`,
    amount: sql<string>`COALESCE(SUM(${voucherItemReportAmountSql(journalVoucherItems.debit, params.currency)}), 0)::text`,
  })
    .from(journalVouchers)
    .leftJoin(journalVoucherItems, and(
      eq(journalVoucherItems.voucherId, journalVouchers.id), eq(journalVoucherItems.isDeleted, 0), voucherItemCurrencyCondition(params.currency),
    ))
    .where(and(
      eq(journalVouchers.isDeleted, 0),
      eq(journalVouchers.status, 'draft'),
      startDate ? gte(journalVouchers.date, startDate) : undefined,
      endDate ? lte(journalVouchers.date, endDate) : undefined,
      allCurrencies ? undefined : isNotNull(journalVoucherItems.id),
    ));
  return {
    count: sums?.count ?? 0,
    amount: fin(sums?.amount).round(4).toString(),
    currency: allCurrencies ? 'IRR' : String(params.currency).toUpperCase(),
    startDate,
    endDate,
  };
}
