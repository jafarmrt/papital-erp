import type { Item } from '../../types';
import type { InvoiceDocItem } from '../invoices/invoiceForm';
import { leadCurrency } from './leadCurrencyTotals';

/** v12 evaluation: a good picked in the stock tab of a sales file, taken to the file's proforma */
export interface LeadPick {
  itemId: number;
  code: string;
  name: string;
  unit: string;
  quantity: number;
  /** the price the tab showed, and its currency; null when the item had none */
  price: number | null;
  currency: string;
}

/** One line for each good: picking it again changes its quantity and price, and a quantity of zero takes it off */
export function withLeadPick(picks: readonly LeadPick[], pick: LeadPick): LeadPick[] {
  const rest = picks.filter(p => p.itemId !== pick.itemId);
  if (!(pick.quantity > 0)) return rest;
  return rest.length === picks.length ? [...rest, pick] : picks.map(p => (p.itemId === pick.itemId ? pick : p));
}

export interface PickedLines {
  lines: InvoiceDocItem[];
  /** the goods that go with no price, because they have none in the currency of the file */
  withoutPrice: string[];
  /** the goods the server no longer lists */
  missing: string[];
}

/** The lines of the proforma: each price in the currency of the file, never a number of another currency */
export function pickedInvoiceLines(picks: readonly LeadPick[], rows: readonly Item[], currency: string | null | undefined): PickedLines {
  const result: PickedLines = { lines: [], withoutPrice: [], missing: [] };
  for (const pick of picks) {
    const item = rows.find(row => Number(row.id) === pick.itemId);
    if (!item) {
      result.missing.push(pick.name);
      continue;
    }
    const priced = pick.price !== null && leadCurrency(pick.currency) === leadCurrency(currency);
    if (!priced) result.withoutPrice.push(pick.name);
    result.lines.push({ item, quantity: pick.quantity, unitPrice: priced ? pick.price ?? 0 : 0, discount: 0 });
  }
  return result;
}
