import { sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import type { ReportRange } from '../../lib/reports/reportPeriods.js';

/**
 * Site design piece 16 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.12): how many of each item sold in a range, net of
 * returns, for «پرفروش‌ها» on the site. The documents the management sales report (`salesReportQuery.ts`) starts from: a
 * sales invoice (and an old finalised proforma, which gets the sales voucher) and a return from sale, final and not removed,
 * by the document's own date; a return counts against its item. Unlike the report's view in toman, a document in another
 * currency with no rate still counts, since only its quantities are read. No amount, cost or party is read. Only the items
 * that sold more than they came back are returned.
 */
export async function netSoldQuantities(range: ReportRange): Promise<Map<number, number>> {
  const res = await orm.execute(sql`
    SELECT di.item_id, SUM(CASE WHEN d.type = 'return' THEN -di.quantity ELSE di.quantity END)::text AS qty
      FROM document_items di
      JOIN documents d ON d.id = di.document_id
     WHERE di.is_deleted = 0
       AND di.item_id IS NOT NULL
       AND d.is_deleted = 0
       AND d.status = 'final'
       AND d.type IN ('invoice', 'proforma', 'return')
       AND d.date >= ${range.from}::date
       AND d.date < ${range.to}::date + 1
     GROUP BY di.item_id
    HAVING SUM(CASE WHEN d.type = 'return' THEN -di.quantity ELSE di.quantity END) > 0`);
  const out = new Map<number, number>();
  for (const row of res.rows as Array<{ item_id: number | string; qty: string }>) {
    const qty = Number(row.qty);
    if (Number.isFinite(qty) && qty > 0) out.set(Number(row.item_id), qty);
  }
  return out;
}
