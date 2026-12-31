import { inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { items } from '../../db/schema.js';
import { AppError, ValidationError } from '../../errors/customErrors.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { priceInMainUnit, quantityInMainUnit, ratioText, secondUnitOf, type EnteredUnitInput, type StockWay } from '../../lib/units/secondUnit.js';
import { sameUnit, UNIT_QTY_PLACES } from '../../lib/units/standardUnits.js';
import { normalizeDateToDbTimestamp } from '../../utils.js';
import { ItemWarehouseStockService } from './itemWarehouseStock.service.js';
import { lastStockMovementDay, stockForBackdatedLine } from './stockMovementDate.js';

/**
 * v12 (request 7): quantities written in the second unit of an item, turned into its main unit before anything of the
 * document is checked, counted or valued. A line without `enteredUnit` is not touched.
 */

/** What stays on the document line of what the user wrote (`document_items.entered_*`) */
export interface EnteredAmounts {
  enteredQuantity: number;
  enteredUnit: string;
  enteredRatio: number;
}

export type EnteredLine = EnteredUnitInput & { itemId: number | string };

interface UnitItem {
  name: string;
  code: string;
  unit: string;
  secondUnit: string | null;
  secondUnitRatio: number | null;
}

const isWritten = (line: EnteredUnitInput) => Boolean(line.enteredUnit?.trim());

async function unitItems(tx: DbExecutor, lines: readonly EnteredLine[]): Promise<Map<number, UnitItem>> {
  const rows = await tx.select({ id: items.id, name: items.name, code: items.code, unit: items.unit, secondUnit: items.secondUnit, secondUnitRatio: items.secondUnitRatio })
    .from(items).where(inArray(items.id, [...new Set(lines.map(line => Number(line.itemId)))]));
  return new Map(rows.map(row => [row.id, row]));
}

/** The ratio a line is turned with: null when it is written in the main unit; an unknown unit or an old ratio is refused */
function ratioOfLine(line: EnteredLine, item: UnitItem): { unit: string; ratio: string } | null {
  const written = String(line.enteredUnit).trim();
  if (sameUnit(written, item.unit)) return null;
  const second = secondUnitOf(item);
  if (!second || !sameUnit(written, second.unit)) {
    throw new ValidationError(
      `واحد «${written}» برای کالای «${item.name}» (${item.code}) تعریف نشده است؛ واحد آن «${item.unit}»${second ? ` یا «${second.unit}»` : ''} است.`,
      { itemId: Number(line.itemId), unit: written }, 'LINE_UNIT_UNKNOWN',
    );
  }
  const shown = line.enteredRatio;
  if (shown !== undefined && shown !== null && String(shown) !== '' && !fin(shown).subtract(second.ratio).abs().lessThan('0.000000001')) {
    throw new AppError(
      `نسبت واحدهای کالای «${item.name}» (${item.code}) عوض شده است: اکنون ${ratioText(item.unit, second)}. فرم را دوباره باز کنید و مقدار را بسنجید.`,
      409, 'ITEM_SECOND_UNIT_CHANGED', { itemId: Number(line.itemId), ratio: second.ratio },
    );
  }
  return second;
}

/** One quantity in the main unit, with what stays on the line; a quantity too small for the four decimals of the stock is refused */
function turned(quantity: DecimalValue, second: { unit: string; ratio: string }, item: UnitItem, held?: DecimalValue | null, way?: StockWay): { quantity: FinancialDecimal; entered: EnteredAmounts } {
  const written = fin(quantity).round(UNIT_QTY_PLACES);
  const main = quantityInMainUnit(written, second.ratio, held, way);
  if (written.isPositive() && !main.isPositive()) {
    throw new ValidationError(
      `${written.toString()} ${second.unit} از کالای «${item.name}» (${item.code}) در واحد «${item.unit}» از چهار رقم اعشار کمتر است و ثبت نمی‌شود.`,
      undefined, 'LINE_QUANTITY_TOO_SMALL',
    );
  }
  return { quantity: main, entered: { enteredQuantity: written.toNumber(), enteredUnit: second.unit, enteredRatio: Number(second.ratio) } };
}

/**
 * The stock the lines find, by item and warehouse: the one of now, or, for an item that has moved on a later day, the one a
 * backdated line meets.
 */
async function stocksFound(tx: DbExecutor, itemIds: readonly number[], { date, way }: Pick<MovedStock<never>, 'date' | 'way'>): Promise<(itemId: number, warehouse: string) => FinancialDecimal> {
  const day = normalizeDateToDbTimestamp(date).slice(0, 10);
  const present: number[] = [];
  const past = new Map<number, Map<string, FinancialDecimal>>();
  for (const id of new Set(itemIds)) {
    const last = await lastStockMovementDay(tx, id);
    if (last === null || last <= day) present.push(id);
    else past.set(id, await stockForBackdatedLine(tx, id, day, way));
  }
  const stocks = await ItemWarehouseStockService.getStocksForItems(tx, present);
  return (itemId, warehouse) => past.get(itemId)?.get(warehouse) ?? fin(stocks.get(itemId)?.byCode[warehouse] ?? 0);
}

export interface TurnedLine {
  /** in the main unit of the item */
  quantity: string;
  entered: EnteredAmounts;
}

/** The stock a line moves: the code of its warehouse, whether it takes goods from there or brings them in, and on which day */
export interface MovedStock<L> {
  date: string;
  way: 'out' | 'in';
  warehouseOf: (line: L) => string;
}

/**
 * The lines written in a second unit, by their place. `moved` is given once the items are locked: each line is then turned
 * beside the stock it finds in its warehouse (`quantityInMainUnit`), after what the lines before it moved. With `onRefused` a
 * refused line is told of and left out (the preview of the Excel import).
 */
export async function linesInMainUnit<L extends EnteredLine & { quantity: DecimalValue }>(
  tx: DbExecutor, lines: readonly L[], moved?: MovedStock<L> | null, onRefused?: (line: L, error: AppError) => void,
): Promise<Map<number, TurnedLine>> {
  const found = new Map<number, TurnedLine>();
  if (!lines.some(isWritten)) return found;
  const known = await unitItems(tx, lines);
  const stockIn = moved ? await stocksFound(tx, lines.flatMap(line => (isWritten(line) ? [Number(line.itemId)] : [])), moved) : null;
  const movedBefore = new Map<string, FinancialDecimal>();
  for (const [place, line] of lines.entries()) {
    const item = known.get(Number(line.itemId));
    const warehouse = moved?.warehouseOf(line) ?? '';
    const key = `${Number(line.itemId)}|${warehouse}`;
    const before = movedBefore.get(key) ?? fin(0);
    let quantity = fin(line.quantity);
    try {
      const second = item && isWritten(line) ? ratioOfLine(line, item) : null;
      if (item && second && quantity.isPositive()) {
        const stock = stockIn?.(Number(line.itemId), warehouse);
        const main = turned(line.quantity, second, item, moved?.way === 'in' ? stock?.add(before) : stock?.subtract(before), moved?.way);
        quantity = main.quantity;
        found.set(place, { quantity: quantity.toString(), entered: main.entered });
      }
    } catch (err) {
      if (!onRefused || !(err instanceof AppError)) throw err;
      onRefused(line, err);
    }
    movedBefore.set(key, before.add(quantity));
  }
  return found;
}

/** Lines already on a document (a draft), by their place, turned again beside the stock with the ratio each was written with */
export async function recordedLinesInMainUnit<L extends { itemId: number; quantity: DecimalValue; enteredQuantity: DecimalValue | null; enteredRatio: DecimalValue | null }>(
  tx: DbExecutor, lines: readonly L[], moved: MovedStock<L>,
): Promise<Map<number, FinancialDecimal>> {
  const found = new Map<number, FinancialDecimal>();
  const stockIn = await stocksFound(tx, lines.flatMap(line => (line.enteredRatio ? [line.itemId] : [])), moved);
  const movedBefore = new Map<string, FinancialDecimal>();
  for (const [place, line] of lines.entries()) {
    const warehouse = moved.warehouseOf(line);
    const key = `${line.itemId}|${warehouse}`;
    const before = movedBefore.get(key) ?? fin(0);
    let quantity = fin(line.quantity);
    if (line.enteredQuantity && line.enteredRatio) {
      const stock = stockIn(line.itemId, warehouse);
      quantity = quantityInMainUnit(line.enteredQuantity, line.enteredRatio, moved.way === 'in' ? stock.add(before) : stock.subtract(before), moved.way);
      found.set(place, quantity);
    }
    movedBefore.set(key, before.add(quantity));
  }
  return found;
}

/** Counts written in a second unit, by their place; a count of what the book stock holds is the book stock */
export async function countsInMainUnit<L extends EnteredLine>(
  tx: DbExecutor, lines: readonly L[], countOf: (line: L) => DecimalValue | undefined | null, bookOf: (line: L) => DecimalValue,
): Promise<Map<number, TurnedLine>> {
  const found = new Map<number, TurnedLine>();
  if (!lines.some(isWritten)) return found;
  const known = await unitItems(tx, lines);
  for (const [place, line] of lines.entries()) {
    const item = known.get(Number(line.itemId));
    const second = item && isWritten(line) ? ratioOfLine(line, item) : null;
    const count = countOf(line);
    if (!item || !second || count === undefined || count === null || String(count).trim() === '' || fin(count).isNegative()) continue;
    const main = turned(count, second, item, bookOf(line), 'count');
    found.set(place, { quantity: main.quantity.toString(), entered: main.entered });
  }
  return found;
}

/** The price of a turned line in the main unit, by the amount that was written */
export const turnedPrice = (price: DecimalValue, line: TurnedLine): string => priceInMainUnit(price, line.entered.enteredQuantity, line.quantity).toString();
