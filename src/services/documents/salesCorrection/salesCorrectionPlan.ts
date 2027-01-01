import { AppError, ValidationError } from '../../../errors/customErrors.js';
import type { SalesCorrectionLineInput } from '../../../lib/documents/salesCorrection.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { currencyScale } from '../../../lib/currencyScale.js';
import { UNIT_PRICE_PLACES } from '../../../lib/units/secondUnit.js';
import { percentVatOf } from '../../../lib/vatFormula.js';
import { givenPrice, shownPrice } from '../writtenUnitPrice.js';
import { lineNet, priceNet, pricedWithin, sumOf, type SalesInvoiceState, type SalesLineState, type SalesPrice } from './salesCorrectionState.js';

/**
 * v12 request 9: what a correction changes, worked out from what the books hold now and not from the last price, so that a
 * correction back to the first price also brings the customer's debt back to the first amount, whatever came between.
 *
 * Goods that came back before the correction keep the price they were credited with: an item is to be worth the new price for
 * what the customer still has, and what the returns credited for the rest. The difference to what it is worth now is the
 * correction, spread over the lines of the item, in sales and in the discount.
 */
export interface PlannedSalesLine {
  line: SalesLineState;
  price: SalesPrice;
  /** what sales and the discount of the line change by */
  gross: FinancialDecimal;
  discount: FinancialDecimal;
}

export interface SalesCorrectionPlan {
  lines: PlannedSalesLine[];
  gross: FinancialDecimal;
  discount: FinancialDecimal;
  vat: FinancialDecimal;
  /** what the customer owes more, or less with a minus */
  amount: FinancialDecimal;
}

export interface InvoiceVat { percent: number; issued: FinancialDecimal; currency: string }

/** The price a line is given, at the decimals of its column; the one it has, or was issued with, is kept to its last decimal */
function wantedUnitPrice(line: SalesLineState, input: SalesCorrectionLineInput): FinancialDecimal {
  const price = givenPrice(line, input, 'SALES_CORRECTION_UNIT').round(UNIT_PRICE_PLACES);
  const same = [line.issued, line.now].find(own => shownPrice(line, own.unitPrice) === shownPrice(line, price));
  return same ? same.unitPrice : price;
}

function wantedPrices(lines: readonly SalesLineState[], inputs: readonly SalesCorrectionLineInput[]): Map<number, SalesPrice> {
  const wanted = new Map<number, SalesPrice>();
  for (const input of inputs) {
    const line = lines.find(l => l.id === input.documentItemId);
    if (!line) throw new AppError('یکی از ردیف‌ها در این فاکتور نیست؛ پنجره را ببندید و دوباره باز کنید.', 422, 'SALES_CORRECTION_LINE_UNKNOWN');
    if (wanted.has(line.id)) throw new ValidationError('هر ردیف فاکتور فقط یک بار فرستاده می‌شود.', undefined, 'SALES_CORRECTION_LINE_TWICE');
    const price = { unitPrice: wantedUnitPrice(line, input), discount: fin(input.discount).round(4) };
    if (price.unitPrice.isNegative() || price.discount.isNegative()) throw new ValidationError('قیمت و تخفیف نمی‌توانند منفی باشند.', undefined, 'SALES_CORRECTION_NEGATIVE');
    if (priceNet(line.quantity, price).round(4).isNegative()) {
      throw new AppError(`تخفیف ردیف «${line.itemName}» از مبلغ آن بیشتر است.`, 422, 'SALES_CORRECTION_DISCOUNT_ABOVE_PRICE');
    }
    wanted.set(line.id, price);
  }
  return wanted;
}

/** What each line of an item takes of an amount: by its net, else by its quantity; the last one takes what rounding leaves */
function shareOut(amount: FinancialDecimal, own: readonly SalesLineState[]): FinancialDecimal[] {
  const nets = own.map(lineNet);
  const byNet = sumOf(nets).isPositive() && nets.every(net => !net.isNegative());
  const weights = byNet ? nets : own.map(l => l.quantity);
  const total = sumOf(weights);
  let left = amount;
  return own.map((_, i) => {
    const part = i === own.length - 1 ? left : amount.multiply(weights[i]).divide(total, 4);
    left = left.subtract(part);
    return part;
  });
}

function planItem(own: readonly SalesLineState[], wanted: ReadonlyMap<number, SalesPrice>, returned: SalesInvoiceState['returned']): PlannedSalesLine[] {
  const quantity = sumOf(own.map(l => l.quantity));
  const back = returned.get(own[0].itemId) ?? { quantity: fin(0), net: fin(0) };
  const left = quantity.subtract(back.quantity);
  // all of it came back: the customer has nothing whose price could change
  if (!left.isPositive()) return [];
  const ofLeft = (amount: FinancialDecimal) => (back.quantity.isZero() ? amount.round(4) : amount.multiply(left).divide(quantity, 4));
  const priceOf = (line: SalesLineState) => wanted.get(line.id) ?? line.now;
  const changed = own.some(l => !priceOf(l).unitPrice.equals(l.now.unitPrice) || !priceOf(l).discount.equals(l.now.discount));
  const worth = sumOf(own.map(lineNet)).subtract(back.net);
  // once a return with another price is voided, the same prices again put the books right (`returnVoidCorrection.ts`)
  const outOfLine = worth.subtract(ofLeft(sumOf(own.map(l => priceNet(l.quantity, l.now))))).abs().greaterThan(pricedWithin(quantity));
  const credited = shareOut(back.net, own);
  const planned = own.map((line, i): PlannedSalesLine => {
    const price = priceOf(line);
    const returnedDiscount = back.quantity.isZero() ? fin(0) : line.discount.multiply(back.quantity).divide(quantity, 4);
    const net = ofLeft(priceNet(line.quantity, price)).add(credited[i]).subtract(lineNet(line)).round(4);
    const discount = ofLeft(price.discount).add(returnedDiscount).subtract(line.discount).round(4);
    return { line, price, gross: net.add(discount), discount };
  });
  if (changed) return planned;
  // with nothing back, sales and the discount of each line are exact; returns are priced within four decimals
  const off = back.quantity.isZero() ? planned.some(p => !p.gross.isZero() || !p.discount.isZero()) : outOfLine;
  return off ? planned : [];
}

/** VAT follows the whole net of the invoice by its percent; an amount entered without a percent follows it in proportion */
function vatChange(state: SalesInvoiceState, change: FinancialDecimal, vat: InvoiceVat): FinancialDecimal {
  const issuedNet = sumOf(state.lines.map(l => priceNet(l.quantity, l.issued))).round(4);
  const vatOf = (net: FinancialDecimal) => {
    if (vat.percent > 0) return percentVatOf(net, vat.percent, vat.currency);
    return vat.issued.isZero() || !issuedNet.isPositive() ? fin(0) : vat.issued.multiply(net).divide(issuedNet, 12).round(currencyScale(vat.currency));
  };
  const netAfter = sumOf(state.lines.map(lineNet)).add(change).round(4);
  return vatOf(netAfter).subtract(vatOf(issuedNet)).subtract(state.vatCorrected);
}

function planOfItems(state: SalesInvoiceState, itemIds: readonly number[], wanted: ReadonlyMap<number, SalesPrice>, vat: InvoiceVat): SalesCorrectionPlan | null {
  const lines = itemIds.flatMap(itemId => planItem(state.lines.filter(l => l.itemId === itemId), wanted, state.returned));
  if (lines.length === 0) return null;
  const gross = sumOf(lines.map(l => l.gross));
  const discount = sumOf(lines.map(l => l.discount));
  const change = gross.subtract(discount);
  const vatDifference = vatChange(state, change, vat);
  return { lines, gross, discount, vat: vatDifference, amount: change.add(vatDifference) };
}

export function planSalesCorrection(state: SalesInvoiceState, inputs: readonly SalesCorrectionLineInput[], vat: InvoiceVat): SalesCorrectionPlan {
  const wanted = wantedPrices(state.lines, inputs);
  const plan = planOfItems(state, [...new Set(state.lines.filter(l => wanted.has(l.id)).map(l => l.itemId))], wanted, vat);
  if (plan) return plan;
  throw new AppError('این قیمت‌ها همان قیمت‌های کنونی فاکتورند و چیزی برای اصلاح نیست. برای کالایی که همه‌اش برگشته هم تفاوتی حساب نمی‌شود.', 422, 'SALES_CORRECTION_NO_CHANGE');
}

/** What puts every line back on its price now, once a return that kept another price is gone; null when nothing is off */
export const planAtPricesNow = (state: SalesInvoiceState, vat: InvoiceVat): SalesCorrectionPlan | null =>
  planOfItems(state, [...new Set(state.lines.map(l => l.itemId))], new Map(), vat);
