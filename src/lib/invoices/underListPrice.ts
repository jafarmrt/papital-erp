import { amountDecimalsOf } from '../currencyScale.js';
import { fin, type DecimalValue } from '../financialDecimal.js';
import { percentDiscountOf } from '../transactions/discountPercent.js';

/**
 * v12 evaluation: a sale under the list price. It is only said, on the invoice form, the recorded document and its approval;
 * nothing is refused and no approval is added. A line is under the list when, after its discount, it is sold for less than the
 * lowest price of the configured price lists on the day of the document, less the percent discount the customer always gets
 * (`customers.discount_percent`). An item without a list price in the document's currency on that day is not judged.
 */
export interface UnderListLine {
  itemName: string;
  /** the price of one unit after the discount of the line */
  netUnitPrice: number;
  /** the lowest list price of the day */
  listPrice: number;
}

/** `GET /documents/:id/under-list-price` */
export interface UnderListNotice {
  lines: UnderListLine[];
  /** the discount the customer always gets, already taken off the list price */
  customerPercent: number | null;
}

/** `GET /items/prices/lowest` */
export interface LowestListPrice { itemId: number; price: string }

export interface PricedLine { itemName: string; quantity: DecimalValue; unitPrice: DecimalValue; discount: DecimalValue }

export function underListLine(line: PricedLine, listPrice: DecimalValue | undefined, customerPercent: number | null, currency: string): UnderListLine | null {
  const quantity = fin(line.quantity);
  if (listPrice === undefined || !fin(listPrice).isPositive() || !quantity.isPositive()) return null;
  const decimals = amountDecimalsOf(currency);
  const net = quantity.multiply(line.unitPrice).subtract(line.discount);
  const least = quantity.multiply(listPrice).subtract(customerPercent ? percentDiscountOf(quantity, listPrice, customerPercent, currency) : 0);
  // a price turned from the second unit, or a rounded discount, may miss the list by the last decimal
  if (least.subtract(net).compareTo(fin(1).divide(10 ** decimals, 4)) <= 0) return null;
  return { itemName: line.itemName, netUnitPrice: net.divide(quantity, decimals).toNumber(), listPrice: fin(listPrice).toNumber() };
}

export const UNDER_LIST_LABEL = 'زیر قیمت فهرست';

/** «هر واحد ۹۰٬۰۰۰ ریال پس از تخفیف؛ پایین‌ترین قیمت فهرست در روز سند ۱۰۰٬۰۰۰ ریال» */
export const underListText = (line: UnderListLine, money: (amount: number) => string): string =>
  `هر واحد ${money(line.netUnitPrice)} پس از تخفیف؛ پایین‌ترین قیمت فهرست در روز سند ${money(line.listPrice)}`;
