import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';
import { formatPersianNumber } from '../../utils/persianNumber.js';
import { UNIT_QTY_PLACES, sameUnit, standardUnitRate } from './standardUnits.js';

/**
 * v12 (request 7 of the 1405 data entry): an item may have a second unit with a fixed ratio («هر بسته ۱۲ عدد»). A quantity and
 * its price can be written in either; the stock, the Kardex, the average cost and every report stay in the main unit, and
 * the document line keeps what was written. Shared by the forms, the Excel import and the server.
 */

/** Decimals of the ratio: a second unit larger than the main one («هر کارتن ۱۲ عدد») has a ratio of 1/12 */
export const RATIO_PLACES = 12;
/** The largest second unit whose size its twelve decimals still tell apart */
const LARGEST_SECOND_UNIT = 500_000;
/** Decimals of a unit price in the main unit, so that quantity × price gives back the amount that was written */
export const UNIT_PRICE_PLACES = 10;

/** The body fields of a line written in the second unit, beside its quantity and price */
export interface EnteredUnitInput {
  /** the unit the quantity and the price of the line are in; empty for the main unit */
  enteredUnit?: string | null;
  /** the ratio the form showed; the server refuses another one than the item has now */
  enteredRatio?: number | string | null;
}

export interface SecondUnit {
  unit: string;
  /** how many second units one main unit holds */
  ratio: string;
}

/** The second unit of an item as the lists of the app carry it, or null */
export function secondUnitOf(item: { secondUnit?: string | null; secondUnitRatio?: DecimalValue | null } | null | undefined): SecondUnit | null {
  const unit = item?.secondUnit?.trim();
  return unit && item?.secondUnitRatio && fin(item.secondUnitRatio).isPositive() ? { unit, ratio: fin(item.secondUnitRatio).toString() } : null;
}

/**
 * How many main units one second unit holds, when that is the plain number the user wrote («هر کارتن ۱۲ عدد»): the ratio keeps
 * only twelve decimals of 1/12, and a quantity must be 12 times the cartons, not 1/0.083333333333 times. Null when it is not one.
 */
function mainPerSecond(ratio: DecimalValue): FinancialDecimal | null {
  const [kept, whole] = [fin(ratio).round(RATIO_PLACES), fin(1).divide(ratio, RATIO_PLACES)];
  for (let places = 0; places <= UNIT_QTY_PLACES; places++) {
    const count = whole.round(places);
    if (count.isPositive() && fin(1).divide(count, RATIO_PLACES).equals(kept)) return count;
  }
  return null;
}

const inMain = (entered: DecimalValue, ratio: DecimalValue): FinancialDecimal => {
  const count = mainPerSecond(ratio);
  return count ? fin(entered).multiply(count) : fin(entered).divide(ratio, RATIO_PLACES);
};

const FEW_ROUNDINGS = fin('0.0003');
const WHOLE_SHARE = '0.15';
/** How far a stock can be from the pieces it is read as: a few roundings of the stock, and never a part of a piece someone could have written */
function roundingOf(ratio: DecimalValue, share: string): FinancialDecimal {
  const part = fin(share).multiply(inMain(1, ratio));
  return part.lessThan(FEW_ROUNDINGS) ? part : FEW_ROUNDINGS;
}

/** Whether one second unit is an exact quantity of the stock («گرم» of a «کیلوگرم», a carton of 12): then nothing is ever rounded */
const fitsStock = (ratio: DecimalValue): boolean => inMain(1, ratio).round(UNIT_QTY_PLACES).equals(inMain(1, ratio));

/** How far a quantity turned beside a stock can be from the same quantity turned alone */
export const turnedApart = (ratio: DecimalValue): FinancialDecimal => (fitsStock(ratio) ? fin(0) : roundingOf(ratio, WHOLE_SHARE).add('0.0001'));

/** Decimals of a number of pieces, each with the share of a piece that counts as rounding: 10 pieces are not 10.2 */
const PIECES = [WHOLE_SHARE, '0.005', '0.0005'];

/**
 * How many second units a stock holds, when it is what those round to: 3.3333 is 100 of thirty to a main unit. Whole ones are
 * looked for first, then tenths and hundredths, but none coarser than the quantity that was written (`entered`): 10.2 pieces are
 * not added to a stock read in whole ones. Null for a stock that is no such number (weighed or bought in the main unit).
 */
function secondUnitsIn(stock: FinancialDecimal, ratio: DecimalValue, entered: DecimalValue): FinancialDecimal | null {
  const exact = stock.multiply(ratio);
  for (const [places, share] of PIECES.entries()) {
    if (!fin(entered).round(places).equals(fin(entered))) continue;
    const count = exact.round(places);
    if (!inMain(count, ratio).round(UNIT_QTY_PLACES).subtract(stock).abs().greaterThan(roundingOf(ratio, share))) return count;
  }
  return null;
}

/** What a quantity does to the stock it is turned beside: taken from it, added to it, or a count of it */
export type StockWay = 'out' | 'in' | 'count';

/**
 * A quantity of the second unit in the main one, at the four decimals of the stock. Turned alone, one piece of 24 is 0.0417 and
 * using the 24 one by one would need 1.0008. So a line that moves stock is turned beside it (`held`): the stock is read as so
 * many pieces, and what moves is the difference to the stock of the pieces after it. The stock is then always what its pieces
 * round to, 24 single pieces take exactly 1, and the last one leaves zero. A count that finds the pieces of the book stock is
 * the book stock. A stock that is no number of pieces is measured by its own rounding alone, and a second unit that is an exact
 * quantity of the stock needs none of this.
 */
export function quantityInMainUnit(entered: DecimalValue, ratio: DecimalValue, held?: DecimalValue | null, way: StockWay = 'out'): FinancialDecimal {
  const exact = inMain(entered, ratio);
  const alone = exact.round(UNIT_QTY_PLACES);
  if (held === undefined || held === null || !alone.isPositive() || !fin(held).isPositive()) return alone;
  if (fitsStock(ratio) && exact.equals(alone)) return alone;
  const stock = fin(held).round(UNIT_QTY_PLACES);
  const pieces = fitsStock(ratio) ? null : secondUnitsIn(stock, ratio, entered);
  if (pieces && way === 'count') return pieces.equals(fin(entered)) ? stock : alone;
  if (pieces) {
    const after = way === 'in' ? pieces.add(entered) : pieces.subtract(entered);
    if (after.isNegative()) return alone;
    const moved = inMain(after, ratio).round(UNIT_QTY_PLACES).subtract(stock).abs();
    return moved.isPositive() ? moved : alone;
  }
  return way !== 'in' && !stock.subtract(exact).abs().greaterThan(roundingOf(ratio, '0.05')) ? stock : alone;
}

/** The price of one main unit that keeps the amount of the line: quantity × price as they were written */
export const priceInMainUnit = (price: DecimalValue, entered: DecimalValue, mainQuantity: DecimalValue): FinancialDecimal => (
  fin(price).multiply(entered).divide(mainQuantity, UNIT_PRICE_PLACES)
);

/** The price of one second unit, for a form that starts from the price of the main one */
export function priceInSecondUnit(price: DecimalValue, ratio: DecimalValue): FinancialDecimal {
  const count = mainPerSecond(ratio);
  return count ? fin(price).multiply(count).round(UNIT_QTY_PLACES) : fin(price).divide(ratio, UNIT_QTY_PLACES);
}

const plain = (value: DecimalValue): string => formatPersianNumber(fin(value).toNumber(), UNIT_QTY_PLACES);

/** The number and the side a ratio is read by: «هر بسته ۱۲ عدد», or «هر کارتن ۱۲ عدد» when the second unit is the larger one */
export function ratioReading(ratio: DecimalValue): { mainIsLarger: boolean; count: string } {
  const turned = fin(ratio).lessThan(1) ? mainPerSecond(ratio) : null;
  return { mainIsLarger: turned === null, count: (turned ?? fin(ratio)).toString() };
}

/** The ratio a form's number and side stand for */
export function ratioFrom(count: DecimalValue, mainIsLarger: boolean): string {
  if (!fin(count).isPositive()) return '';
  return (mainIsLarger ? fin(count).round(RATIO_PLACES) : fin(1).divide(count, RATIO_PLACES)).toString();
}

export function ratioText(mainUnit: string, second: SecondUnit): string {
  const { mainIsLarger, count } = ratioReading(second.ratio);
  return mainIsLarger ? `هر ${mainUnit} ${plain(count)} ${second.unit}` : `هر ${second.unit} ${plain(count)} ${mainUnit}`;
}

/** Why a second unit cannot be kept beside the main one, or null */
export function secondUnitProblem(mainUnit: string, unit: string, ratio: DecimalValue | null | undefined): string | null {
  if (!unit.trim()) return ratio && !fin(ratio).isZero() ? 'نام واحد دوم را بنویسید یا نسبت آن را هم خالی کنید.' : null;
  if (sameUnit(mainUnit, unit)) return 'واحد دوم همان واحد اصلی کالا است؛ واحد دیگری بنویسید یا آن را خالی کنید.';
  if (!ratio || !fin(ratio).isPositive()) return `نسبت «${unit.trim()}» به «${mainUnit.trim()}» باید عددی بزرگ‌تر از صفر باشد.`;
  const known = standardUnitRate(unit, mainUnit);
  if (known !== null && !fin(ratio).subtract(known).abs().lessThan('0.000001')) return `${ratioText(mainUnit.trim(), { unit: unit.trim(), ratio: String(known) })} است؛ نسبت را درست کنید.`;
  const kept = fin(ratio).round(RATIO_PLACES);
  const exact = fin(1).divide(ratio, RATIO_PLACES).multiply(kept).equals(1);
  if (!exact && known === null && kept.multiply(LARGEST_SECOND_UNIT).lessThan(1)) return `هر «${unit.trim()}» حداکثر ${plain(LARGEST_SECOND_UNIT)} «${mainUnit.trim()}» می‌پذیرد؛ نسبت را درست کنید.`;
  return null;
}

type UnitItem = { unit?: string | null; secondUnit?: string | null; secondUnitRatio?: DecimalValue | null };

/** A form keeps a line as it was typed; `enteredUnit` is the second unit of its item, or empty for the main one */
const chosenUnit = (item: UnitItem | null | undefined, enteredUnit: string | null | undefined): SecondUnit | null => (enteredUnit ? secondUnitOf(item) : null);

/** The quantity of a form's line in the main unit of its item, as the server will turn it */
export function mainQuantityOf(item: UnitItem | null | undefined, quantity: number, enteredUnit: string | null | undefined, held?: DecimalValue | null, way: StockWay = 'out'): number {
  const second = chosenUnit(item, enteredUnit);
  return second && quantity > 0 ? quantityInMainUnit(quantity, second.ratio, held, way).toNumber() : quantity;
}

/** A price known for the main unit (the last purchase price), in the unit of the line */
export function priceForUnit(item: UnitItem | null | undefined, price: number, enteredUnit: string | null | undefined): number {
  const second = chosenUnit(item, enteredUnit);
  return second ? priceInSecondUnit(price, second.ratio).toNumber() : price;
}

/** What a request says of the unit of a line, beside its quantity and price */
export function enteredUnitFields(item: UnitItem | null | undefined, enteredUnit: string | null | undefined): EnteredUnitInput {
  const second = chosenUnit(item, enteredUnit);
  return second ? { enteredUnit: second.unit, enteredRatio: second.ratio } : {};
}

/** What was typed on a recorded line, beside its quantity in the main unit: «۱۰۰ دانه»; null for a line typed in the main one */
export function enteredText(line: { enteredQuantity?: number | string | null; enteredUnit?: string | null }): string | null {
  return line.enteredUnit && line.enteredQuantity ? `${plain(line.enteredQuantity)} ${line.enteredUnit}` : null;
}
