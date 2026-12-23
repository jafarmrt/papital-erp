import { fin, type DecimalValue } from '../financialDecimal.js';
import { formatPersianNumber } from '../../utils/persianNumber.js';

/**
 * The one sellable stock rule (AGENTS.md §4.6), for the server's gate, the shops and the browser's forms: a warehouse
 * sells its own stock less the reservations that take from it, and never more than the total stock less every reservation.
 * A sales proforma's line takes from one warehouse; a project reservation names none, so it comes off the total only.
 */
export interface WarehouseSellableInput {
  /** the item's stock in the warehouse */
  locationStock: DecimalValue;
  /** the item's stock in every warehouse */
  totalStock: DecimalValue;
  /** the reservations of others that take from this warehouse */
  reservedHere: DecimalValue;
  /** every reservation of others */
  reservedTotal: DecimalValue;
}

export function warehouseSellable({ locationStock, totalStock, reservedHere, reservedTotal }: WarehouseSellableInput): number {
  const here = fin(locationStock).subtract(fin(reservedHere));
  const all = fin(totalStock).subtract(fin(reservedTotal));
  const lower = here.lessThan(all) ? here : all;
  return lower.isPositive() ? lower.toNumber() : 0;
}

/**
 * The reserved quantity by warehouse code. Only a sales proforma's line names a warehouse; a line left on a warehouse that
 * is no longer active keeps its own text as the key, so it is held in no active warehouse.
 */
export function reservedByWarehouse(reservations: ReadonlyArray<{ warehouseCode?: string | null; reservedQty?: unknown }>): Record<string, number> {
  const byCode = new Map<string, number>();
  for (const r of reservations) {
    if (r.warehouseCode) byCode.set(r.warehouseCode, fin(byCode.get(r.warehouseCode) ?? 0).add(Number(r.reservedQty) || 0).toNumber());
  }
  return Object.fromEntries(byCode);
}

/** What the reservations by warehouse take from `location` and from every other warehouse */
export function reservedHereAndElsewhere(byWarehouse: Record<string, number> | null | undefined, location: string): { here: number; elsewhere: number } {
  let here = fin(0);
  let elsewhere = fin(0);
  for (const [code, qty] of Object.entries(byWarehouse ?? {})) {
    if (code === location) here = here.add(Number(qty) || 0);
    else elsewhere = elsewhere.add(Number(qty) || 0);
  }
  return { here: here.toNumber(), elsewhere: elsewhere.toNumber() };
}

/** The reserved quantity in a message, with the part that is held in other warehouses when there is one */
export function reservedQuantityText(reserved: number, reservedElsewhere: number): string {
  const total = formatPersianNumber(reserved, 4);
  return reservedElsewhere > 0 ? `${total} (${formatPersianNumber(reservedElsewhere, 4)} از انبارهای دیگر)` : total;
}
