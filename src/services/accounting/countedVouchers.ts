import { and, eq, lte, not, sql, type SQL } from 'drizzle-orm';
import { journalVouchers } from '../../db/schema.js';
import { countedVoucherStatusSql } from './voucherItemAmount.js';
import { yearEndClosingCutoff, yearEndClosingVoucherSql } from './yearEndClosingVouchers.js';

/** which vouchers a report counts beside the approved ones; without a choice neither the closing vouchers of its last day nor drafts */
export interface VoucherChoice {
  includeClosing?: boolean;
  /** v12: «با پیش‌نویس‌ها», a preview: the drafts are counted as if they were approved */
  includeDrafts?: boolean;
}

/** the vouchers a balance «up to» a day counts, as the trial balance does (v12: shared by the ratios and the prepayments of the balance sheet) */
export function countedVouchers(asOfDate: string | undefined, choice: VoucherChoice): SQL | undefined {
  const cutoff = yearEndClosingCutoff(choice.includeClosing, asOfDate);
  return and(
    eq(journalVouchers.isDeleted, 0),
    countedVoucherStatusSql(choice.includeDrafts),
    asOfDate ? lte(journalVouchers.date, asOfDate) : undefined,
    cutoff ? not(sql`(${yearEndClosingVoucherSql} AND ${journalVouchers.date} >= ${cutoff})`) : undefined,
  );
}
