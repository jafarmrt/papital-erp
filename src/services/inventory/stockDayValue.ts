import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { CONVERSION_TYPE } from '../../lib/documents/documentDirection.js';
import type { InventoryCostKind, InventoryLastCost } from '../../lib/reports/inventoryValueReport.js';
import { PURCHASE_COST_KARDEX_TYPE } from '../../lib/transactions/correctedRowTypes.js';
import { KARDEX_VALUE_TYPE, KARDEX_WAC_TOLERANCE, createKardexReplayer, replayKardexWac, type KardexReplayRow } from './kardexReplay.js';
import type { LedgerWarehouseRef } from './warehouseResolver.js';

/**
 * v12: one item's stock and weighted average cost at the end of a day, from its whole Kardex.
 *
 * - The quantity counts the rows up to the day that are a movement: no voided row and no reversal of one, the ledger rule of
 *   the stock checks (`LEDGER_ROW_FILTER`). So a document entered again with its own day after a void counts once, also on
 *   the days before the void. A document voided after its own day was locked is the exception (`countedUntil`,
 *   docs/rules/reports.md «Voids of Locked Days»): up to the day before the void its rows and corrections are those of a
 *   document that stands, so the stock value reported for a locked day stays what it was.
 * - The cost is the replay of the live engine (`createKardexReplayer`, registration order) over the rows up to the day. A
 *   voided row and its reversal go in together once both days have come, as the engine did them, so today's cost is the one
 *   on the item's card; before the day of the void neither goes in.
 * - An item no movement ever gave a cost keeps the one typed on its card, as the replay does (TD-136). One that got its
 *   first cost after the day has none on that day, as the ledger has none for it.
 * - The cost comes from the last movement that brought one. Surplus stock of a count is taken in at the cost the item has, so
 *   a count is named only when it brought another one, or when no movement before it is known as the source.
 * - A purchase price corrected later counts from the day of the correction (`value` row). It moves no goods, so an item
 *   that stood still before it still does. The corrections of a document that was voided later go in with it and its
 *   reversal, on the day of the void, and are never named as the source of the cost.
 */
export interface KardexDayRow extends KardexReplayRow {
  itemId: number;
  /** ISO day */
  day: string;
  location: string | null;
  isOpening: boolean;
  /** a receipt or purchase whose line has no price (donated goods): it came in at the cost the item had */
  isFree: boolean;
  /** ISO day the document of a price correction (`value` row) was voided, if it was */
  voidedDay?: string | null;
  /** ISO day of the void of a document whose own day was locked then: before it the row counts as if nothing was voided */
  countedUntil?: string | null;
}

export interface StockDayValue {
  /** places with a balance on the day; `null` for one that names no warehouse */
  places: Array<{ warehouse: LedgerWarehouseRef | null; quantity: FinancialDecimal }>;
  unitCost: FinancialDecimal;
  lastCost: InventoryLastCost | null;
  /** ISO day of the last movement out and of the first one in, transfers between warehouses aside */
  lastOut: string | null;
  firstIn: string | null;
}

const ITEM_CARD: InventoryLastCost = { kind: 'item_card', date: null, ref: null };

const isIn = (row: KardexDayRow) => row.type === 'in' || row.type === 'transfer_in';
const isOut = (row: KardexDayRow) => row.type === 'out' || row.type === 'transfer_out';
const isTransfer = (row: KardexDayRow) => row.documentType === 'transfer' || row.type.startsWith('transfer_');

/** the kind of cost a movement brings; none for one at a cost the item had (a return, a released material, donated goods) */
function costKindOf(row: KardexDayRow): InventoryCostKind | null {
  if (row.documentType === 'receipt' || row.documentType === 'purchase') return row.isFree ? null : 'purchase';
  if (row.documentType === 'production_receipt') return 'production';
  if (row.documentType === CONVERSION_TYPE) return 'conversion';
  if (row.documentType === 'audit') return row.isOpening ? 'opening' : 'count';
  return null;
}

/** `rows`: every Kardex row of the item, voided and later ones too, in registration order */
export function stockDayValue(
  item: { wac: string | null },
  rows: KardexDayRow[],
  asOf: string,
  resolve: (raw: unknown) => LedgerWarehouseRef | null,
): StockDayValue {
  const byId = new Map(rows.map(row => [row.id, row]));
  const originalOf = (row: KardexDayRow) => (row.reversalOfId === null ? undefined : byId.get(row.reversalOfId));
  const voidedOn = new Map<number, string>();
  for (const row of rows) {
    if (row.isDeleted !== 1 && row.reversalOfId !== null) voidedOn.set(row.reversalOfId, row.day);
  }
  const replayer = createKardexReplayer(rows, 0);
  const stands = (row: KardexDayRow) => Boolean(row.countedUntil && row.countedUntil > asOf);
  const isVoided = (row: KardexDayRow) => row.isDeleted === 1 && !stands(row);

  const places = new Map<number | null, { warehouse: LedgerWarehouseRef | null; quantity: FinancialDecimal }>();
  let unitCost = fin(0);
  let lastCost: InventoryLastCost | null = null;
  let lastOut: string | null = null;
  let firstIn: string | null = null;

  for (const row of rows) {
    if (row.day > asOf || !replayer.counts(row)) continue;
    const original = originalOf(row);
    if (isVoided(row)) {
      // a voided row goes in with its reversal
      if ((voidedOn.get(row.id) ?? '') > asOf) continue;
    } else if (original?.isDeleted === 1 && original.day > asOf) continue;
    if (row.voidedDay && row.voidedDay > asOf && !stands(row)) continue;
    const costBefore = unitCost;
    const step = replayer.apply(row);
    if (step) unitCost = step.wac;
    if (row.type === KARDEX_VALUE_TYPE) {
      if (!unitCost.equals(costBefore) && (!row.voidedDay || stands(row))) lastCost = { kind: row.documentType === PURCHASE_COST_KARDEX_TYPE ? 'purchase_cost' : 'price_correction', date: row.day, ref: row.documentRef };
      continue;
    }
    // a voided row and its reversal cancel out and are no movement
    if (isVoided(row) || original?.isDeleted === 1) continue;

    const quantity = isIn(row) ? fin(row.quantity) : fin(row.quantity).negate();
    const warehouse = resolve(row.location);
    const place = places.get(warehouse?.id ?? null) ?? { warehouse, quantity: fin(0) };
    places.set(warehouse?.id ?? null, { warehouse, quantity: place.quantity.add(quantity) });
    if (isTransfer(row)) continue;
    if (isOut(row)) {
      if (lastOut === null || row.day > lastOut) lastOut = row.day;
      continue;
    }
    if (firstIn === null || row.day < firstIn) firstIn = row.day;
    const kind = row.reversalOfId === null && fin(row.unitPrice ?? 0).isPositive() ? costKindOf(row) : null;
    const sameCost = fin(row.unitPrice ?? 0).subtract(costBefore).abs().lessThanOrEqual(KARDEX_WAC_TOLERANCE);
    if (kind && !(kind === 'count' && sameCost && lastCost)) lastCost = { kind, date: row.day, ref: row.documentRef };
    // donated goods as the first stock came in at the cost typed on the card, unless a voided row had brought one before them
    if (row.isFree && !lastCost && costBefore.isZero() && unitCost.isPositive() && !rows.some(r => isVoided(r) && r.id < row.id)) lastCost = ITEM_CARD;
  }

  if (!unitCost.isPositive()) {
    // the cost typed on the card stands only for an item that never got one from a movement
    const everCosted = replayKardexWac(rows, 0).wac.isPositive();
    unitCost = everCosted ? fin(0) : fin(item.wac ?? 0);
    lastCost = unitCost.isPositive() ? ITEM_CARD : null;
  }
  return { places: [...places.values()].filter(place => !place.quantity.isZero()), unitCost, lastCost, lastOut, firstIn };
}
