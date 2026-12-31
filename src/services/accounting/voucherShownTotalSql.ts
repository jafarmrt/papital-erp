import { sql, type SQL } from 'drizzle-orm';
import { journalVouchers, journalVoucherItems } from '../../db/schema.js';
import type { SearchAmount } from '../../lib/search/globalSearchQuery.js';

const currencyOf = (row: SQL, voucher: SQL): SQL => sql`CASE upper(coalesce(nullif(btrim(${row}), ''), nullif(btrim(${voucher}), ''), 'IRR'))
  WHEN 'ریال' THEN 'IRR' ELSE upper(coalesce(nullif(btrim(${row}), ''), nullif(btrim(${voucher}), ''), 'IRR')) END`;

/**
 * Whether the total the voucher list shows equals the searched amount, by the rule of `voucherShownTotal`: the header total in
 * the rows' own currency when all rows have one currency and rate, otherwise the rial total of the rows.
 */
export function voucherShownTotalEquals(amount: SearchAmount): SQL {
  // compared as shown: whole rials, three decimals of a foreign currency
  const rial = sql`round(${amount.rial}::numeric, 0)`;
  const foreign = sql`round(${amount.foreign}::numeric, 3)`;
  const named = sql`${amount.currency}::text`;
  return sql`EXISTS (
    SELECT 1 FROM (
      SELECT count(DISTINCT (r.currency, r.rate)) AS kinds, max(r.currency) AS currency,
             sum(CASE WHEN r.currency = 'IRR' THEN r.debit ELSE round(r.debit * coalesce(r.rate, 0)) END) AS rial_total
        FROM (
          SELECT vi.debit, ${currencyOf(sql`vi.currency`, sql`${journalVouchers.currency}`)} AS currency,
                 CASE WHEN ${currencyOf(sql`vi.currency`, sql`${journalVouchers.currency}`)} = 'IRR' THEN 1
                      WHEN vi.exchange_rate > 0 THEN vi.exchange_rate END AS rate
            FROM ${journalVoucherItems} vi
           WHERE vi.voucher_id = ${journalVouchers.id} AND vi.is_deleted = 0
        ) r
    ) t
    WHERE CASE
      WHEN t.kinds > 1 THEN round(t.rial_total, 0) = ${rial}
      WHEN coalesce(t.currency, ${currencyOf(sql`NULL::text`, sql`${journalVouchers.currency}`)}) = 'IRR' THEN round(${journalVouchers.totalDebit}, 0) = ${rial}
      ELSE round(${journalVouchers.totalDebit}, 3) = ${foreign}
        AND (${named} IS NULL OR coalesce(t.currency, upper(btrim(${journalVouchers.currency}))) = ${named})
    END)`;
}
