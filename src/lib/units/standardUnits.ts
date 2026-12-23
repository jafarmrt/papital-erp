import { fin } from '../financialDecimal.js';

/**
 * v12 full review, package 5: units with a fixed size, so a purchase in grams reaches an item kept in kilograms without a rate
 * from the user. A unit outside this table («ریسه», «بسته») has no fixed size: its quantity is never guessed.
 */
const FAMILIES: ReadonlyArray<ReadonlyArray<readonly [size: string, names: readonly string[]]>> = [
  [['1', ['گرم', 'g', 'gr', 'gram']], ['1000', ['کیلوگرم', 'کیلو', 'kg', 'kilogram']]],
  [['1', ['میلی‌متر', 'mm']], ['10', ['سانتی‌متر', 'سانت', 'cm']], ['1000', ['متر', 'm', 'meter']]],
  [['1', ['میلی‌لیتر', 'سی‌سی', 'ml', 'cc']], ['1000', ['لیتر', 'l', 'liter']]],
];

/** Decimals of a stock quantity */
export const UNIT_QTY_PLACES = 4;

/** One text for one unit, whatever its spaces, ZWNJ, Arabic letters or case («كيلو گرم» is «کیلوگرم») */
export function unitNameKey(unit: unknown): string {
  return String(unit ?? '').replace(/[\s\u200c]+/g, '').replace(/ك/g, 'ک').replace(/[يى]/g, 'ی').toLowerCase();
}

const SIZES = new Map(FAMILIES.flatMap((family, i) => family.flatMap(([size, names]) => names.map(name => [unitNameKey(name), { family: i, size }] as const))));

export function sameUnit(a: unknown, b: unknown): boolean {
  if (unitNameKey(a) === unitNameKey(b)) return true;
  const [x, y] = [SIZES.get(unitNameKey(a)), SIZES.get(unitNameKey(b))];
  return !!x && !!y && x.family === y.family && x.size === y.size;
}

/** How many `from` one `to` holds (1000 for «گرم» in one «کیلوگرم»), or null when the two have no fixed relation */
export function standardUnitRate(from: unknown, to: unknown): number | null {
  const [x, y] = [SIZES.get(unitNameKey(from)), SIZES.get(unitNameKey(to))];
  return x && y && x.family === y.family ? fin(y.size).divide(x.size).toNumber() : null;
}

/** The quantity in the unit `to`, or null when it cannot be known from the names of the units */
export function quantityInUnit(quantity: number, from: unknown, to: unknown): number | null {
  if (sameUnit(from, to)) return quantity;
  const [x, y] = [SIZES.get(unitNameKey(from)), SIZES.get(unitNameKey(to))];
  return x && y && x.family === y.family ? fin(quantity).multiply(x.size).divide(y.size).round(UNIT_QTY_PLACES).toNumber() : null;
}
