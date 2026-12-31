import { sql, type SQL } from 'drizzle-orm';
import { journalVouchers } from '../../db/schema.js';
import { voucherShownTotal } from '../../lib/accounting/voucherPrintAmounts.js';
import type { CurrencyBalanceRow } from '../../lib/accounting/voucherCurrencyBalance.js';

/**
 * v12: the amount and currency a health list shows for a voucher, by the rule of the voucher list (`voucherShownTotal`): its
 * own currency when all rows have one currency and rate, otherwise its rial total. The lists called every total rial.
 */

const rowsOf = (voucherId: SQL): SQL => sql`(
  SELECT json_agg(json_build_object('debit', vi.debit, 'credit', vi.credit, 'currency', vi.currency, 'exchangeRate', vi.exchange_rate) ORDER BY vi.id)
    FROM journal_voucher_items vi WHERE vi.voucher_id = ${voucherId} AND vi.is_deleted = 0)`;

/** the rows of voucher `v` of the outer query, for `listedVoucherAmount` */
export const LISTED_VOUCHER_ROWS: SQL = rowsOf(sql`v.id`);

/** the same for a query over `journal_vouchers` itself */
export const LISTED_VOUCHER_ROWS_OF_JOURNAL: SQL = rowsOf(sql`${journalVouchers.id}`);

export function listedVoucherAmount(voucher: { totalDebit: unknown; currency: unknown; rows: unknown }): { amount: number; currency: string } {
  const items = Array.isArray(voucher.rows) ? voucher.rows as CurrencyBalanceRow[] : null;
  return voucherShownTotal({ totalDebit: voucher.totalDebit, currency: voucher.currency, items });
}
