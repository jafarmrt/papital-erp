import { sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { warehouses } from '../../db/schema.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { OPENING_KARDEX_ROW } from './itemOpeningValue.js';
import { stockDayValue, type KardexDayRow, type StockDayValue } from './stockDayValue.js';
import { LEDGER_ROW_FILTER } from './stockMovementDate.js';
import { createLedgerLocationResolver } from './warehouseResolver.js';

/**
 * v12: the stock of every item at the end of a day with its weighted average cost then, from the Kardex. The rules of one
 * item are in `stockDayValue`; places are read by the one mapping of Kardex places (`createLedgerLocationResolver`).
 * An item deleted later is in the list of a day on which it had stock.
 */
export interface StockValuation extends StockDayValue {
  itemId: number;
  code: string;
  name: string;
  unit: string | null;
  category: string | null;
  deleted: boolean;
  /** the average cost on the item's card, which is that of today */
  cardCost: FinancialDecimal;
}

interface StockedItem extends Record<string, unknown> {
  id: number;
  code: string | null;
  name: string | null;
  unit: string | null;
  category: string | null;
  is_deleted: number;
  wac: string | null;
}

/** items read in one query of the Kardex, so a long history never stands in memory at once */
const ITEMS_PER_READ = 100;

/**
 * Items with a balance in some place at the end of the day, deleted ones too. The second part of the rows is what the ledger
 * rule leaves out: a document voided after its own day was locked, on a day before the void (`countedUntil` of `stockDayValue`).
 */
async function stockedItems(asOf: string, category: string | null): Promise<StockedItem[]> {
  const res = await orm.execute(sql`
    SELECT i.id, i.code, i.name, i.unit, NULLIF(btrim(COALESCE(i.category, '')), '') AS category, i.is_deleted,
           i.weighted_average_cost::text AS wac
      FROM items i
     WHERE i.id IN (
             SELECT r.item_id
               FROM (SELECT t.item_id, t.location, t.type, t.quantity
                       FROM transactions t
                      WHERE ${LEDGER_ROW_FILTER} AND t.date < (${asOf}::date + 1)
                      UNION ALL
                     SELECT t.item_id, t.location, t.type, t.quantity
                       FROM documents d
                       JOIN transactions t ON t.document_id = d.id AND t.is_deleted = 1 AND t.reversal_of_id IS NULL
                      WHERE d.void_counted_on > ${asOf} AND t.date < (${asOf}::date + 1)) r
              GROUP BY r.item_id, COALESCE(r.location, '')
             HAVING SUM(CASE WHEN r.type IN ('in', 'transfer_in') THEN r.quantity
                             WHEN r.type IN ('out', 'transfer_out') THEN -r.quantity
                             ELSE 0 END) <> 0)
       ${category === null ? sql`` : sql`AND lower(btrim(COALESCE(i.category, ''))) = lower(btrim(${category}::text))`}
     ORDER BY i.id`);
  return res.rows as StockedItem[];
}

/** every Kardex row of the items, voided and later ones too (the replay needs to know them), in registration order */
async function kardexRows(itemIds: number[]): Promise<Map<number, KardexDayRow[]>> {
  const res = await orm.execute(sql`
    SELECT t.id, t.item_id, t.type, t.quantity::text AS quantity, t.unit_price::text AS unit_price, t.total_price::text AS total_price, t.document_type, t.document_ref,
           t.reversal_of_id, t.is_deleted, to_char(t.date, 'YYYY-MM-DD') AS day, t.location,
           COALESCE(${OPENING_KARDEX_ROW} OR (t.document_type = 'audit' AND t.document_ref LIKE 'موجودی اولیه%'), false) AS is_opening,
           CASE WHEN t.document_type IN ('receipt', 'purchase') THEN COALESCE((
             SELECT bool_and(COALESCE(l.unit_price, 0) * l.quantity - COALESCE(l.discount, 0) <= 0)
               FROM document_items l
              WHERE l.document_id = t.document_id AND l.item_id = t.item_id AND (l.is_deleted = 0 OR l.void_counted = 1)), false) ELSE false END AS is_free,
           CASE WHEN t.type = 'value' THEN (
             SELECT to_char(MIN(v.date), 'YYYY-MM-DD')
               FROM purchase_correction_lines cl
               JOIN purchase_corrections pc ON pc.id = cl.correction_id
               JOIN documents d ON d.id = pc.document_id AND d.is_deleted = 1
               JOIN transactions o ON o.document_id = d.id
               JOIN transactions v ON v.reversal_of_id = o.id AND v.is_deleted = 0
              WHERE cl.transaction_id = t.id) END AS voided_day,
           COALESCE(CASE WHEN t.type = 'value' THEN (
             SELECT MIN(d.void_counted_on)
               FROM purchase_correction_lines cl
               JOIN purchase_corrections pc ON pc.id = cl.correction_id
               JOIN documents d ON d.id = pc.document_id
              WHERE cl.transaction_id = t.id) END, own.void_counted_on) AS counted_until
      FROM transactions t
      LEFT JOIN documents own ON own.id = t.document_id AND t.reversal_of_id IS NULL
     WHERE t.item_id IN (${sql.join(itemIds.map(id => sql`${id}`), sql`, `)})
     ORDER BY t.item_id, t.id`);
  const byItem = new Map<number, KardexDayRow[]>();
  for (const r of res.rows as Array<Record<string, unknown>>) {
    const row: KardexDayRow = {
      id: Number(r.id),
      itemId: Number(r.item_id),
      type: String(r.type ?? ''),
      quantity: String(r.quantity ?? '0'),
      unitPrice: r.unit_price === null ? null : String(r.unit_price),
      totalPrice: r.total_price === null ? null : String(r.total_price),
      documentType: r.document_type === null ? null : String(r.document_type),
      documentRef: r.document_ref === null ? null : String(r.document_ref),
      reversalOfId: r.reversal_of_id === null ? null : Number(r.reversal_of_id),
      isDeleted: Number(r.is_deleted ?? 0),
      day: String(r.day ?? ''),
      location: r.location === null ? null : String(r.location),
      isOpening: r.is_opening === true,
      isFree: r.is_free === true,
      voidedDay: r.voided_day ? String(r.voided_day) : null,
      countedUntil: r.counted_until ? String(r.counted_until) : null,
    };
    const list = byItem.get(row.itemId);
    if (list) list.push(row);
    else byItem.set(row.itemId, [row]);
  }
  return byItem;
}

export async function stockValuationOn(asOf: string, category: string | null = null): Promise<StockValuation[]> {
  const allWarehouses = await orm.select({ id: warehouses.id, code: warehouses.code, name: warehouses.name, isActive: warehouses.isActive })
    .from(warehouses);
  const resolve = createLedgerLocationResolver(allWarehouses);
  const stocked = await stockedItems(asOf, category);
  const valued: StockValuation[] = [];
  for (let start = 0; start < stocked.length; start += ITEMS_PER_READ) {
    const part = stocked.slice(start, start + ITEMS_PER_READ);
    const rows = await kardexRows(part.map(item => item.id));
    for (const item of part) {
      const value = stockDayValue(item, rows.get(item.id) ?? [], asOf, resolve);
      if (value.places.length === 0) continue;
      valued.push({
        itemId: item.id, code: item.code ?? '', name: item.name ?? '', unit: item.unit || null, category: item.category,
        deleted: Number(item.is_deleted) === 1, cardCost: fin(item.wac ?? 0), ...value,
      });
    }
  }
  return valued;
}
