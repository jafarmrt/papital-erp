import { and, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { items } from '../../db/schema.js';
import { AppError } from '../../errors/customErrors.js';
import { quantityInUnit, sameUnit, UNIT_QTY_PLACES } from '../../lib/units/standardUnits.js';
import { PURCHASE_UNIT_MISMATCH } from '../../lib/procurement/purchaseUnitError.js';
import { formatPersianNumber } from '../../utils/persianNumber.js';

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
export function assertQuantitiesInItemUnit(rows: readonly UnitQuantity[]): void {
  const wrong = rows.filter(row => row.unit?.trim() && row.itemUnit?.trim() && !sameUnit(row.unit, row.itemUnit));
  if (wrong.length === 0) return;
  const n = (value: number) => formatPersianNumber(value, UNIT_QTY_PLACES);
  const lines = wrong.map(row => {
    const converted = quantityInUnit(row.quantity, row.unit, row.itemUnit);
    return `«${row.itemName}» به ${row.unit?.trim()} نوشته شده و واحد کالا ${row.itemUnit?.trim()} است`
      + (converted ? ` (${n(row.quantity)} ${row.unit?.trim()} = ${n(converted)} ${row.itemUnit?.trim()})` : '');
  });
  throw new AppError(
    `${lines.join('؛ ')}. مقدار خرید را به واحد کالا بنویسید.`, 422, PURCHASE_UNIT_MISMATCH,
    { items: wrong.map(row => ({ itemId: row.itemId, unit: row.unit?.trim(), itemUnit: row.itemUnit?.trim() })) },
  );
}

/** The same check for the lines of purchase orders, whose documents keep a quantity and no unit */
export async function assertOrderLinesInItemUnit(
  tx: DbExecutor, lines: ReadonlyArray<{ itemId: number; itemName?: string; unit?: string; quantity: number }>,
): Promise<void> {
  const withUnit = lines.filter(line => line.unit?.trim());
  if (withUnit.length === 0) return;
  const stored = await tx.select({ id: items.id, name: items.name, unit: items.unit }).from(items)
    .where(and(inArray(items.id, [...new Set(withUnit.map(line => Number(line.itemId)))]), eq(items.isDeleted, 0)));
  const byId = new Map(stored.map(item => [item.id, item]));
  assertQuantitiesInItemUnit(withUnit.map(line => {
    const item = byId.get(Number(line.itemId));
    return { itemId: Number(line.itemId), itemName: item?.name ?? line.itemName ?? '', unit: line.unit, quantity: Number(line.quantity), itemUnit: item?.unit };
  }));
}
