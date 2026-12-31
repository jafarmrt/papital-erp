import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { fin } from '../../lib/financialDecimal.js';
import type { StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import { LEDGER_ROW_FILTER } from '../inventory/stockMovementDate.js';
import { kardexRowsOf } from './stockImportKinds.js';

/** What of an imported row tells it apart from the Kardex rows already in the books */
export interface BookableRow {
  row: Pick<StockImportRow, 'kind'>;
  itemId: number;
  isoDate: string;
  quantity: string;
}

/** Kardex rows already in the books that look like an imported row: same day, item, direction, document type and quantity. */
export async function bookedKeys(tx: DbExecutor, prepared: readonly BookableRow[]): Promise<Set<string>> {
  const keys = new Set<string>();
  const itemIds = [...new Set(prepared.map(p => p.itemId))];
  const days = [...new Set(prepared.map(p => p.isoDate))];
  if (itemIds.length === 0 || days.length === 0) return keys;
  const res = await tx.execute(sql`
    SELECT t.item_id AS "itemId", t.type, t.document_type AS "documentType", t.quantity::text AS quantity,
           to_char(t.date, 'YYYY-MM-DD') AS day
      FROM transactions t
     WHERE t.item_id IN (${sql.join(itemIds.map(id => sql`${id}`), sql`, `)})
       AND to_char(t.date, 'YYYY-MM-DD') IN (${sql.join(days.map(d => sql`${d}`), sql`, `)})
       AND ${LEDGER_ROW_FILTER}`);
  for (const r of (res.rows ?? []) as Array<{ itemId: number; type: string; documentType: string | null; quantity: string; day: string }>) {
    keys.add([r.day, Number(r.itemId), r.type, r.documentType ?? '', fin(r.quantity).round(4).toString()].join('|'));
  }
  return keys;
}

export const isBooked = (booked: ReadonlySet<string>, p: BookableRow) => kardexRowsOf(p.row.kind)
  .some(k => booked.has([p.isoDate, p.itemId, k.type, k.documentType, p.quantity].join('|')));
