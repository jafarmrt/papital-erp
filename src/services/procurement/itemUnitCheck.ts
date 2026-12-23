import { and, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import type { PurchaseRequisitionItemRow } from '../../types.js';
import { items } from '../../db/schema.js';
import { AppError } from '../../errors/customErrors.js';
import { quantityInUnit, sameUnit, UNIT_QTY_PLACES } from '../../lib/units/standardUnits.js';
import { formatPersianNumber } from '../../utils/persianNumber.js';

export const PURCHASE_UNIT_MISMATCH = 'PURCHASE_UNIT_MISMATCH';
export const REQUISITION_UNIT_CHANGED = 'REQUISITION_UNIT_CHANGED';

export interface UnitQuantity {
  itemId: number;
  itemName: string;
  /** the unit the quantity was written in; empty means the item's own unit */
  unit: string | null | undefined;
  quantity: number;
  itemUnit: string | null | undefined;
}

/**
 * v12 full review, package 5: a purchase quantity is stored in the item's unit, so a row written in another unit is refused.
 * Before, the unit was replaced and the quantity stayed: «۴۰ گرم» of an item kept in kilograms was stored as «۴۰ کیلوگرم».
 * The message gives the quantity in the item's unit where the two units have a fixed relation; nothing is converted silently.
 */
export function assertQuantitiesInItemUnit(rows: readonly UnitQuantity[], hint = ''): void {
  const wrong = rows.filter(row => row.unit?.trim() && row.itemUnit?.trim() && !sameUnit(row.unit, row.itemUnit));
  if (wrong.length === 0) return;
  const n = (value: number) => formatPersianNumber(value, UNIT_QTY_PLACES);
  const lines = wrong.map(row => {
    const converted = quantityInUnit(row.quantity, row.unit, row.itemUnit);
    return `«${row.itemName}» به ${row.unit?.trim()} نوشته شده و واحد کالا ${row.itemUnit?.trim()} است`
      + (converted ? ` (${n(row.quantity)} ${row.unit?.trim()} = ${n(converted)} ${row.itemUnit?.trim()})` : '');
  });
  throw new AppError(
    `${lines.join('؛ ')}. مقدار خرید را به واحد کالا بنویسید.${hint}`, 422, PURCHASE_UNIT_MISMATCH,
    { items: wrong.map(row => ({ itemId: row.itemId, unit: row.unit?.trim(), itemUnit: row.itemUnit?.trim() })) },
  );
}

/**
 * The same check for the lines of purchase orders, whose documents keep a quantity and no unit. The rows of the requisition
 * are checked first: when the item's unit was changed after the requisition, its quantity, what is left of it and its approved
 * price are all in the old unit, so an order in either unit would be compared with the wrong numbers.
 */
export async function assertOrderLinesInItemUnit(
  tx: DbExecutor, requisition: { code: string; items?: PurchaseRequisitionItemRow[] | null },
  lines: ReadonlyArray<{ itemId: number; itemName?: string; unit?: string; quantity: number }>,
): Promise<void> {
  const itemIds = [...new Set(lines.map(line => Number(line.itemId)).filter(id => id > 0))];
  if (itemIds.length === 0) return;
  const stored = await tx.select({ id: items.id, name: items.name, unit: items.unit }).from(items)
    .where(and(inArray(items.id, itemIds), eq(items.isDeleted, 0)));
  const byId = new Map(stored.map(item => [item.id, item]));
  const changed = new Map((requisition.items ?? []).flatMap(row => {
    const item = byId.get(Number(row.itemId));
    return item?.unit?.trim() && row.unit?.trim() && !sameUnit(row.unit, item.unit) ? [[item.id, { item, unit: row.unit.trim() }] as const] : [];
  }));
  if (changed.size > 0) {
    throw new AppError(
      `${[...changed.values()].map(({ item, unit }) => `واحد «${item.name}» پس از ثبت درخواست خرید ${requisition.code} از ${unit} به ${item.unit?.trim()} عوض شده است`).join('؛ ')}`
      + '؛ مقدار و قیمت درخواست هنوز به واحد پیشین است. درخواست را رد و سپس بازگشایی کنید، کالا را در آن دوباره از فهرست انتخاب کنید، مقدار را به واحد تازه بنویسید و دوباره تأیید بگیرید. اگر بخشی از درخواست سفارش شده است، مانده را در درخواست تازه‌ای بخواهید.',
      422, REQUISITION_UNIT_CHANGED,
      { items: [...changed.values()].map(({ item, unit }) => ({ itemId: item.id, unit, itemUnit: item.unit?.trim() })) },
    );
  }
  assertQuantitiesInItemUnit(lines.filter(line => line.unit?.trim()).map(line => {
    const item = byId.get(Number(line.itemId));
    return { itemId: Number(line.itemId), itemName: item?.name ?? line.itemName ?? '', unit: line.unit, quantity: Number(line.quantity), itemUnit: item?.unit };
  }));
}
