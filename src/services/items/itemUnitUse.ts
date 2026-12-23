import { and, eq, ne, or, isNull, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents } from '../../db/schema.js';
import { AppError } from '../../errors/customErrors.js';
import { ITEM_UNIT_CHANGE_UNCONFIRMED, unitChangeMeaning, type ItemUnitChange } from '../../lib/items/itemUnitChange.js';
import { sameUnit } from '../../lib/units/standardUnits.js';

/**
 * v11 phase 6.1j (N4): a fully voided document leaves no movement: its rows are deleted and their reversals, which only
 * close them, do not count (the ledger rule of LEDGER_ROW_FILTER, written here since items sit below inventory).
 */
export async function itemHasMovements(tx: DbExecutor, itemId: number): Promise<boolean> {
  const found = await tx.execute(sql`
    SELECT 1 FROM transactions t
     WHERE t.item_id = ${itemId} AND t.is_deleted = 0
       AND NOT EXISTS (SELECT 1 FROM transactions o WHERE o.id = t.reversal_of_id AND o.is_deleted = 1)
     LIMIT 1`);
  return (found.rows ?? []).length > 0;
}

interface UnitItem {
  id: number;
  name: string;
  code: string;
  unit: string | null;
}

/**
 * v12 full review, package 5 (04:M1): what a new unit would touch. The stock, the average cost, the movements and the lines
 * of documents are numbers without a unit, so under a new unit the same numbers mean another amount: 500 grams became 500
 * kilograms. Null when the unit does not really change, or when the item has nothing in the present unit.
 */
export async function itemUnitChange(tx: DbExecutor, item: UnitItem, to: string | null | undefined, stock: number): Promise<ItemUnitChange | null> {
  const from = item.unit?.trim() ?? '';
  if (!from || !to?.trim() || sameUnit(from, to)) return null;
  const openDocuments = await tx.selectDistinct({ id: documents.id, refNumber: documents.refNumber }).from(documents)
    .innerJoin(documentItems, eq(documentItems.documentId, documents.id))
    .where(and(eq(documentItems.itemId, item.id), eq(documents.isDeleted, 0), or(isNull(documents.status), ne(documents.status, 'final'))))
    .orderBy(documents.id);
  // rows that still ask for something: a closed row and a row ordered in full need no unit any more
  const requisitions = (await tx.execute(sql`
    SELECT r.code FROM purchase_requisitions r
     WHERE r.is_deleted = 0 AND r.status NOT IN ('rejected', 'cancelled', 'consolidated')
       AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.items) = 'array' THEN r.items ELSE '[]'::jsonb END) AS row
          WHERE row->>'itemId' = ${String(item.id)}
            AND COALESCE(row->>'closed', 'false') <> 'true'
            AND COALESCE(NULLIF(row->>'remainingQty', ''), row->>'requestedQty', '0')::numeric > 0)
     ORDER BY r.id`)).rows as Array<{ code: string }>;
  const change: ItemUnitChange = {
    from, to: to.trim(), stock,
    openDocuments: openDocuments.map(doc => doc.refNumber ?? String(doc.id)), openRequisitions: requisitions.map(r => r.code),
  };
  const used = stock !== 0 || openDocuments.length > 0 || requisitions.length > 0 || await itemHasMovements(tx, item.id);
  return used ? change : null;
}

const NOT_CONVERTED = 'موجودی، گردش یا سفارش باز دارد و با عوض شدن واحد، مقدار و بهایش تبدیل نمی‌شود';

const meaningOf = (change: ItemUnitChange) => (unitChangeMeaning(change) ? ` (${unitChangeMeaning(change)})` : '');

/** The unit of the item form: the user says that only its name was wrong; another size of unit is another item */
export function unitChangeUnconfirmed(item: UnitItem, change: ItemUnitChange): AppError {
  return new AppError(
    `کالای «${item.name}» ${NOT_CONVERTED}${meaningOf(change)}. اگر فقط نام واحد اشتباه ثبت شده بود، تیک تأیید زیر خانهٔ واحد را بزنید و دوباره ذخیره کنید؛ `
    + 'اگر واحد تازه اندازهٔ دیگری دارد، کالای تازه‌ای با آن واحد بسازید.',
    422, ITEM_UNIT_CHANGE_UNCONFIRMED, { ...change },
  );
}

/** The refusal of an Excel row: a file has no place for the confirmation */
export function unitChangeFromExcelError(item: UnitItem, change: ItemUnitChange): string {
  return `واحد کالای «${item.name}» (${item.code}) از اکسل عوض نمی‌شود، چون ${NOT_CONVERTED}${meaningOf(change)}. `
    + `ستون «واحد» را خالی بگذارید یا «${change.from}» بنویسید؛ اگر فقط نام واحد اشتباه بوده است، آن را در فرم کالا عوض کنید. ردیف ثبت نشد.`;
}
