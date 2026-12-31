import { AppError } from '../../errors/customErrors.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { priceInMainUnit } from '../../lib/units/secondUnit.js';
import { sameUnit } from '../../lib/units/standardUnits.js';

/**
 * v12 (request 7): the price of a recorded line in the windows that correct it. A line written in the second unit shows and takes
 * its price in that unit, as on the invoice; the books keep the one of the main unit.
 */
export interface WrittenLine {
  itemName: string;
  /** the main unit */
  unit: string;
  quantity: FinancialDecimal;
  /** what was written, for a line in the second unit */
  entered: { quantity: FinancialDecimal; unit: string } | null;
}

export const writtenAmounts = (row: { enteredQuantity: DecimalValue | null; enteredUnit: string | null }): WrittenLine['entered'] => (
  row.enteredUnit && fin(row.enteredQuantity ?? 0).isPositive() ? { quantity: fin(row.enteredQuantity ?? 0), unit: row.enteredUnit } : null
);

/** The price of a line as the user reads and writes it: of the unit the line was written in */
export const shownPrice = (line: WrittenLine, price: DecimalValue): number => (
  line.entered ? fin(price).multiply(line.quantity).divide(line.entered.quantity, 4) : fin(price)
).toNumber();

/** A price that does not say its unit is refused on such a line, since the two are many times apart: it is not guessed at */
export function givenPrice(line: WrittenLine, input: { unitPrice: DecimalValue; enteredUnit?: string | null }, code: string): FinancialDecimal {
  if (!line.entered && !input.enteredUnit) return fin(input.unitPrice);
  if (!input.enteredUnit) throw new AppError(`ردیف «${line.itemName}» با واحد «${line.entered?.unit}» ثبت شده است؛ بنویسید بهای تازه برای کدام واحد است.`, 422, code);
  if (sameUnit(input.enteredUnit, line.unit)) return fin(input.unitPrice);
  if (!line.entered || !sameUnit(input.enteredUnit, line.entered.unit)) throw new AppError(`ردیف «${line.itemName}» با واحد «${input.enteredUnit}» ثبت نشده است. صفحه را تازه کنید.`, 422, code);
  return priceInMainUnit(input.unitPrice, line.entered.quantity, line.quantity);
}
