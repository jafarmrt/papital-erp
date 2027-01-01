import { eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import { journalVouchers } from '../../db/schema.js';
import { foldedContains } from '../../lib/search/searchSql.js';
import { voucherHasCurrencyCondition } from './voucherItemAmount.js';

export interface VoucherListFilterParams {
  search?: string;
  voucherType?: string;
  startDate?: string;
  endDate?: string;
  currency?: string;
}

/** The vouchers of the voucher list with these filters, whatever their status: of the list itself and of approving its drafts together */
export function voucherListConditions(params: VoucherListFilterParams): SQL[] {
  const conditions = [eq(journalVouchers.isDeleted, 0)];
  if (params.voucherType && params.voucherType !== 'all') conditions.push(eq(journalVouchers.voucherType, params.voucherType));
  if (params.startDate) conditions.push(gte(journalVouchers.date, params.startDate));
  if (params.endDate) conditions.push(lte(journalVouchers.date, params.endDate));
  const ofCurrency = voucherHasCurrencyCondition(params.currency);
  if (ofCurrency) conditions.push(ofCurrency);
  // v11 phase 6.3p (U8): one search rule (`foldedContains`)
  const searched = foldedContains([
    journalVouchers.description, journalVouchers.manualVoucherNumber, journalVouchers.referenceNumber, sql`CAST(${journalVouchers.voucherNumber} AS TEXT)`,
  ], params.search);
  if (searched) conditions.push(searched);
  return conditions;
}
