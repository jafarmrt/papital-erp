import { and, eq, lte, not, sql, type SQL } from 'drizzle-orm';
import { journalVouchers } from '../../db/schema.js';
import { reportedVoucherStatusSql } from './voucherItemAmount.js';
import { yearEndClosingCutoff, yearEndClosingVoucherSql } from './yearEndClosingVouchers.js';

/** the vouchers a balance «up to» a day counts, as the trial balance does (v12: shared by the ratios and the prepayments of the balance sheet) */
export function countedVouchers(asOfDate: string | undefined, includeClosing: boolean | undefined): SQL | undefined {
  const cutoff = yearEndClosingCutoff(includeClosing, asOfDate);
  return and(
    eq(journalVouchers.isDeleted, 0),
    reportedVoucherStatusSql,
    asOfDate ? lte(journalVouchers.date, asOfDate) : undefined,
    cutoff ? not(sql`(${yearEndClosingVoucherSql} AND ${journalVouchers.date} >= ${cutoff})`) : undefined,
  );
}
