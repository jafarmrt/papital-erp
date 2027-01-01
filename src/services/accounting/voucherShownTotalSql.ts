import { sql, type SQL } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { journalVouchers, journalVoucherItems } from '../../db/schema.js';
import type { SearchAmount } from '../../lib/search/globalSearchQuery.js';

/** `currencyCodeOf` in SQL: the first non-blank of the row's and the voucher's currency, «ریال» as IRR */
const CURRENCY: SQL = sql`replace(upper(coalesce(nullif(btrim(vi.currency), ''), nullif(btrim(v.currency), ''), 'IRR')), 'ریال', 'IRR')`;

/**
 * The newest vouchers whose total, as the voucher list shows it, equals the searched amount, by the rule of
 * `voucherShownTotal`: the header total in the rows' own currency when all rows have one currency and rate, otherwise the rial
 * total of the rows; whole rials and three decimals of a foreign currency. Rows are grouped only for a voucher whose header
 * total could be the one, or that is not all in rials.
 */
export async function vouchersOfShownTotal(amount: SearchAmount, limit: number): Promise<number[]> {
  const rial = sql`round(${amount.rial}::numeric, 0)`;
  const foreign = sql`round(${amount.foreign}::numeric, 3)`;
  const found = await orm.execute<{ id: number }>(sql`
    SELECT v.id
      FROM (SELECT id FROM ${journalVouchers}
             WHERE round(total_debit, 0) = ${rial} OR round(total_debit, 3) = ${foreign} OR currency NOT IN ('IRR', '')
             UNION
            SELECT voucher_id FROM ${journalVoucherItems} WHERE is_deleted = 0 AND currency NOT IN ('IRR', '')) candidate
      JOIN ${journalVouchers} v ON v.id = candidate.id AND v.is_deleted = 0
      LEFT JOIN ${journalVoucherItems} vi ON vi.voucher_id = v.id AND vi.is_deleted = 0
     CROSS JOIN LATERAL (SELECT ${CURRENCY} AS currency, CASE WHEN ${CURRENCY} = 'IRR' THEN 1 WHEN vi.exchange_rate > 0 THEN vi.exchange_rate END AS rate) r
     GROUP BY v.id
    HAVING CASE
             WHEN count(DISTINCT (r.currency, r.rate)) > 1
               THEN round(sum(CASE WHEN r.currency = 'IRR' THEN vi.debit ELSE round(vi.debit * coalesce(r.rate, 0)) END), 0) = ${rial}
             WHEN max(r.currency) = 'IRR' THEN round(v.total_debit, 0) = ${rial}
             ELSE round(v.total_debit, 3) = ${foreign} AND (${amount.currency}::text IS NULL OR max(r.currency) = ${amount.currency}::text)
           END
     ORDER BY v.date DESC, v.id DESC
     LIMIT ${limit}`);
  return found.rows.map(row => Number(row.id));
}
