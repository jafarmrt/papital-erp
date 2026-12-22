import { sql, type SQL } from 'drizzle-orm';

/**
 * v10.1.14 (D-03): the vouchers behind each voucher of a report, nearest first: a reversal (`REV-V…`, `VOID-REPOST-V…`,
 * `RE-REV-V…`) stands for the voucher it reverses, by the rule of `voucherSourceKinds`, so the reversal of a voided
 * document's voucher is found with that document. Columns: `voucher_id`, `cur_id` (a voucher of its chain), `depth`.
 * Recursive, so the query starts with `WITH RECURSIVE`.
 */
export function voucherChainCte(name: SQL, voucherIds: SQL): SQL {
  return sql`${name} AS (
    SELECT v.id AS voucher_id, v.id AS cur_id, v.reference_number, v.reference_id, 0 AS depth
      FROM journal_vouchers v
     WHERE v.id IN (${voucherIds})
    UNION ALL
    SELECT c.voucher_id, o.id, o.reference_number, o.reference_id, c.depth + 1
      FROM ${name} c
      JOIN journal_vouchers o ON o.id = c.reference_id
     WHERE c.depth < 5 AND c.reference_number ~ '^(REV-V|VOID-REPOST-V|RE-REV-V)'
  )`;
}
