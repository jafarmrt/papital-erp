import { reservedHereAndElsewhere, warehouseSellable } from './inventory/warehouseSellable';

/**
 * Stock availability & sellable calculation helper for frontend components.
 * Consolidates inventory location checks and reservation deductions.
 */

export interface SellableStockResult {
  loc: number;
  total: number;
  /** every reservation of others */
  reserved: number;
  /** the part of `reserved` that takes from other warehouses than the chosen one (0 without a chosen warehouse) */
  reservedElsewhere: number;
  sellable: number;
}

/**
 * Sellable stock of an item row in a warehouse by the server's own rule (`warehouseSellable`, AGENTS.md §4.6): the
 * warehouse's stock less the reservations that take from it (`reserved_by_warehouse`), at most the total less every
 * reservation. Without a warehouse it is the total less every reservation.
 */
export function getSellableStock(item: object | null | undefined, location: string): SellableStockResult {
  if (!item) {
    return { loc: 0, total: 0, reserved: 0, reservedElsewhere: 0, sellable: 0 };
  }

  // کالای ورودی از API می‌آید (کلیدهای پویای stock_<کد انبار>)؛ فیلدها با narrowing خوانده می‌شوند
  const record = item as Record<string, unknown>;
  const stocks = record.stocks;
  const locKey = location ? `stock_${location}` : '';
  let loc = 0;
  if (locKey && record[locKey] !== undefined) {
    loc = Number(record[locKey]) || 0;
  } else if (stocks && typeof stocks === 'object' && location && (stocks as Record<string, unknown>)[location] !== undefined) {
    loc = Number((stocks as Record<string, unknown>)[location]) || 0;
  } else if (!location) {
    // If no specific location is requested, loc defaults to total current stock
    loc = Number(record.current_stock ?? record.currentStock ?? 0) || 0;
  } else {
    // Location specified but not found in item stocks -> 0 in that location
    loc = 0;
  }

  const total = Number(record.current_stock ?? record.currentStock ?? 0) || 0;
  const reserved = Number(record.reserved_stock ?? record.reservedStock ?? 0) || 0;
  const held = location
    ? reservedHereAndElsewhere(record.reserved_by_warehouse as Record<string, number> | null | undefined, location)
    : { here: 0, elsewhere: 0 };
  const sellable = warehouseSellable({ locationStock: loc, totalStock: total, reservedHere: held.here, reservedTotal: reserved });

  return {
    loc,
    total,
    reserved,
    reservedElsewhere: held.elsewhere,
    sellable
  };
}
