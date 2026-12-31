import { historyImportAmount } from './historyImportAmount.js';
/**
 * v11 history import (tools 2 and 3 of the 1405 replay): the contract between the warehouse Excel import window and the
 * server. The window reads the cleaned sheets «ورود به انبار», «خروج دستی» and «اقلام فاکتور», the user maps each item
 * code, warehouse, supplier and customer once, and the window sends one resolved row per Excel row. The server previews them (the real services in a
 * transaction that is rolled back) or posts them all in one transaction, day by day; one refused row posts nothing.
 */

/** one month at a time (warehouse and sales rows together), so a post (a preview pass, then the real one) answers well
 * within the proxy's two minutes and holds its locks briefly */
export const STOCK_IMPORT_MAX_ROWS = 400;

/**
 * What one Excel row becomes: opening stock on the first day (Dr inventory / Cr opening capital), a purchase receipt with
 * its price and supplier, a production receipt with its cost, a consumption remittance, a waste document, or a transfer
 * between two warehouses (tool 2); a final sales invoice, one per Excel invoice number, or a sales return of an invoice
 * the import recorded, found by its Excel number (tool 3).
 */
export type StockImportKind = 'opening' | 'purchase' | 'production' | 'consumption' | 'waste' | 'transfer' | 'conversion_out' | 'conversion_in' | 'sale' | 'return';

/** v12: the part of a conversion of goods («تبدیل») a kind is; null for every other kind */
export const conversionSideOfKind = (kind: StockImportKind): 'out' | 'in' | null => (kind === 'conversion_out' ? 'out' : kind === 'conversion_in' ? 'in' : null);

export interface StockImportRow {
  /** the Excel row number, for messages */
  rowNo: number;
  /** the sheet the row came from */
  sheet: string;
  /** the date as written in Excel (Jalali, `1405-01-05` or `1405/01/05`) */
  date: string;
  kind: StockImportKind;
  /** the item's code in the app (the Excel code, or the code the user mapped it to); the server finds the item by it */
  itemCode: string;
  /** the quantity as decimal text, in `unit` */
  quantity: string;
  /** v12 (request 7): «واحد», the unit of the quantity and the price: the item's own one, or its second one; empty is its own */
  unit?: string | null;
  /** opening, purchase and production: the unit cost in rials, as decimal text */
  unitCost?: string | null;
  /** the warehouse (code) the stock enters or leaves; empty = the default warehouse */
  warehouse?: string | null;
  /** transfer only: the warehouse (code) the stock enters */
  toWarehouse?: string | null;
  /**
   * v12 (request 10), transfer only: an «انتقال» row, which is one document with the rows of its day, warehouses and slip number;
   * without it («انتقال به نمایش») each row is a document of its own
   */
  together?: boolean;
  /** purchase only: the supplier */
  supplierId?: number | null;
  /** consumption only: the colleague who received the goods */
  recipientPersonnelId?: number | null;
  /**
   * sale and return: the Excel invoice number; the lines of one number are one invoice, and a return names its invoice.
   * conversion: the number its rows share in the two warehouse sheets
   */
  invoiceRef?: string;
  /** sale only: the customer (a party of type customer or both) */
  customerId?: number | null;
  /** sale only: the unit price in rials, as decimal text (in euros on a euro invoice) */
  unitPrice?: string | null;
  /**
   * v12 colleague sales part B3: a euro invoice (always for a partner; for an ordinary customer since request 21): its
   * lines carry «قیمت ارزی» as `unitPrice` and «نرخ تسعیر» (rials per euro) as `exchangeRate`; every line of one invoice shares them
   */
  currency?: 'EUR' | null;
  exchangeRate?: string | null;
  /** sale only: the sales file («پرونده» of «ارتباط با مشتری») this invoice closed, from the «شماره پرونده» column */
  leadId?: number | null;
  /** sale only: the number printed on the paper invoice; the lines of one invoice name one or none */
  paperNumber?: string;
  /** request 23, sale only: the invoice is recorded with the mark «منتظر تأیید», and why; every line of one invoice shares them */
  awaitingApproval?: boolean;
  awaitingReason?: string;
  /** the Excel slip or invoice number (شماره فاکتور / شماره قبض), kept in the notes; rows of one slip share a document */
  slipRef?: string;
  description?: string;
  /** the user has seen that this row looks like one already recorded and wants it recorded again */
  duplicateAccepted?: boolean;
}

export type StockImportRowStatus = 'ok' | 'error' | 'duplicate';

export interface StockImportRowOutcome {
  rowNo: number;
  sheet: string;
  status: StockImportRowStatus;
  /** the reason of an error or a duplicate, in Persian */
  message?: string;
  /** the document number the row went into, on a posted import */
  created?: string[];
  /** the row's code names no item of the app: the window offers to map it to another code */
  unknownCode?: string;
}

/** A euro invoice of the file as the server recorded it (or tried it): decimal text, the rate in rials per euro */
export interface StockImportEuroInvoice {
  invoiceRef: string;
  lines: number;
  /** the invoice's amount in euros */
  total: string;
  exchangeRate: string;
  rialTotal: string;
}

/**
 * Request 18: a purchase receipt of the file settled from a supplier payment recorded before the goods came in (decimal text,
 * rials)
 */
export interface StockImportAdvance {
  /** «شماره فاکتور مرجع» of the receipt, as written */
  slipRef: string;
  paymentNumber: string;
  /** ISO day of the payment */
  paymentDate: string;
  amount: string;
  /** what of the payment still stays on account */
  left: string;
}

export interface StockImportResult {
  /** true only when every row was posted */
  committed: boolean;
  rows: StockImportRowOutcome[];
  okCount: number;
  errorCount: number;
  duplicateCount: number;
  /** the euro invoices that were accepted, so the user can compare each total with the Excel file */
  euroInvoices: StockImportEuroInvoice[];
  /** the receipts settled from earlier payments; empty for a user who may not read treasury rows */
  advances: StockImportAdvance[];
}

/**
 * Within a day: stock comes in first (opening, purchases, production), then is converted, then moves between warehouses, then leaves (sales
 * first); a return comes last, since it may return what was sold the same day. A conversion comes before the moves and
 * what leaves, since what it made can go to the display or be sold that day.
 */
const KIND_ORDER: Record<StockImportKind, number> = { opening: 0, purchase: 1, production: 2, conversion_out: 3, conversion_in: 3, transfer: 4, sale: 5, consumption: 6, waste: 7, return: 8 };

export const STOCK_IMPORT_INCOMING_KINDS: ReadonlySet<StockImportKind> = new Set(['opening', 'purchase', 'production']);

/**
 * The order rows are posted in: by day, then the kind order above, then the Excel order. The Excel sheets are not in date
 * order, and stock must not go below zero on a day it ends above zero.
 */
export function stockImportOrder<T extends { isoDate: string; row: Pick<StockImportRow, 'kind' | 'rowNo' | 'sheet'> }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.isoDate !== b.isoDate) return a.isoDate < b.isoDate ? -1 : 1;
    const k = KIND_ORDER[a.row.kind] - KIND_ORDER[b.row.kind];
    if (k !== 0) return k;
    if (a.row.sheet !== b.row.sheet) return a.row.sheet < b.row.sheet ? -1 : 1;
    return a.row.rowNo - b.row.rowNo;
  });
}

/**
 * v12: a conversion that uses what another one of the same day made comes after it, wherever the two stand in the sheets. The
 * rows come in the order of `stockImportOrder` with their items found, since one item can be written with more than one code.
 */
export function chainedConversions<T extends { isoDate: string; itemId: number; row: StockImportRow }>(sorted: T[]): T[] {
  const waiting = new Map<string, T[]>();
  for (const r of sorted) {
    if (!conversionSideOfKind(r.row.kind)) continue;
    const key = String(stockImportDocumentKey(r.isoDate, r.row));
    waiting.set(key, [...(waiting.get(key) ?? []), r]);
  }
  if (waiting.size < 2) return sorted;
  const ordered: T[] = [];
  while (waiting.size > 0) {
    const day = [...waiting.values()][0][0].isoDate;
    const ofDay = [...waiting].filter(([, group]) => group[0].isoDate === day);
    const takes = (group: T[], from: T[]) => group.some(r => r.row.kind === 'conversion_out' && from.some(m => m.row.kind === 'conversion_in' && m.itemId === r.itemId));
    /** a conversion this one waits for */
    const before = ([key, group]: [string, T[]]) => ofDay.find(([other, others]) => other !== key && takes(group, others));
    // the first that waits for nothing; when all wait, back from the first one to a circle, and there the first in the sheets
    let next = ofDay.find(one => !before(one)) ?? ofDay[0];
    const walked: string[] = [];
    for (let earlier = before(next); earlier && !walked.includes(next[0]); earlier = before(next)) {
      walked.push(next[0]);
      next = earlier;
    }
    const circle = walked.slice(walked.indexOf(next[0]));
    next = ofDay.find(([key]) => circle.includes(key)) ?? next;
    ordered.push(...next[1]);
    waiting.delete(next[0]);
  }
  return sorted.map(r => (conversionSideOfKind(r.row.kind) ? ordered.shift() ?? r : r));
}

/**
 * Rows that become one document, as a hand entry would make them: a purchase per supplier, day, warehouse and slip; a
 * production receipt per day, warehouse and slip; a consumption or waste per day, warehouse, slip and recipient. Opening
 * rows have no shared document (each is its own Kardex row), nor have «انتقال به نمایش» rows; «انتقال» rows are one transfer per
 * day, source, destination and slip. A sale is
 * one invoice per Excel number (its lines must share the day and the customer); a return one per day, invoice and warehouse;
 * a conversion one per day and number, its two sides together.
 */
export function stockImportDocumentKey(isoDate: string, row: StockImportRow): string | null {
  const wh = (row.warehouse ?? '').trim();
  const slip = (row.slipRef ?? '').trim();
  switch (row.kind) {
    case 'purchase': return ['purchase', isoDate, row.supplierId ?? '', wh, slip].join('|');
    case 'production': return ['production', isoDate, wh, slip].join('|');
    case 'consumption': return ['consumption', isoDate, wh, slip, row.recipientPersonnelId ?? ''].join('|');
    case 'waste': return ['waste', isoDate, wh, slip].join('|');
    case 'transfer': return row.together ? ['transfer', isoDate, wh, (row.toWarehouse ?? '').trim(), slip].join('|') : null;
    case 'conversion_out': case 'conversion_in': return ['conversion', isoDate, (row.invoiceRef ?? '').trim()].join('|');
    case 'sale': return ['sale', (row.invoiceRef ?? '').trim()].join('|');
    case 'return': return ['return', isoDate, (row.invoiceRef ?? '').trim(), wh].join('|');
    default: return null;
  }
}

/** Two rows are the same movement when they have the same day, kind, item, quantity, warehouses and invoice. */
export function stockImportDuplicateKey(isoDate: string, row: StockImportRow, itemId: number, quantity: string): string {
  return [isoDate, row.kind, itemId, quantity, (row.warehouse ?? '').trim(), (row.toWarehouse ?? '').trim(), (row.invoiceRef ?? '').trim()].join('|');
}

/** The notes a document is recorded with: the Excel slip number and the rows' texts. */
export function stockImportNotes(slipRef: string | undefined, descriptions: Array<string | undefined>): string {
  const texts = [...new Set(descriptions.map(d => (d ?? '').trim()).filter(Boolean))];
  const slip = (slipRef ?? '').trim();
  return ['ورود سابقه از اکسل', slip ? `(شماره اکسل: ${slip})` : '', texts.join('؛ ')].filter(Boolean).join(' ');
}

/**
 * The Excel invoice number a cell names: the cell holds «61», «۶۱» or «فاکتور 61»; one number in it is the invoice number,
 * anything else is kept as written. Shared by the sales rows, the returns and the treasury receipts that name an invoice.
 */
export function excelInvoiceNumber(cell: string | null | undefined): string {
  const text = String(cell ?? '').replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).trim();
  const numbers = text.match(/\d+/g) ?? [];
  // leading zeros dropped on the digits themselves (a long number would lose digits through a float)
  return numbers.length === 1 ? numbers[0].replace(/^0+(?=\d)/, '') : text;
}

/**
 * A sales line's unit price below this many rials is taken for a price in euros or thousands of tomans (Excel invoice 55
 * was priced in euros under «قیمت یورویی»), so the import asks for the rial price; a euro price has its own column.
 */
export const SALE_MIN_UNIT_PRICE_RIAL = 1000;

export const SALE_PRICE_TOO_LOW_MESSAGE = (price: string) =>
  `قیمت واحد ${price} ریال برای فروش یک کالا بسیار کم است و احتمالاً به یورو یا هزار تومان نوشته شده؛ قیمت ریالی واحد را در ستون «قیمت» بنویسید.`;

/** Why an Excel invoice waits whose lines name two paper invoices */
export const PAPER_NUMBERS_DIFFER = 'ردیف‌های آن «شماره فاکتور کاغذی»های مختلف دارند؛ یک فاکتور یک شماره کاغذی دارد';

export const SALE_EURO_POLICY_MESSAGE =
  'سیاست قیمتی این ردیف «قیمت یورویی» است؛ برای فاکتور یورویی ستون‌های «قیمت ارزی» (یورو برای هر واحد) و «نرخ تسعیر» (ریال برای هر یورو) را پر کنید، یا قیمت ریالی را در «قیمت» بنویسید و «سیاست قیمتی» را به ریالی تغییر دهید یا خالی بگذارید.';

export const SALE_EURO_COLUMNS_MESSAGE =
  'برای فاکتور یورویی هر دو ستون «قیمت ارزی» (یورو برای هر واحد، حداکثر چهار رقم اعشار) و «نرخ تسعیر» (ریال برای هر یورو) را پر کنید.';

/**
 * v12 colleague sales part B3 (review of #512): why a euro line's price and rate cannot be taken, or null. Both are exact
 * decimals of at most four places (as the server reads them), and the line is worth at least the rial floor of a sale, so a
 * rial or toman amount typed as the euro price, or a near-zero one, never posts.
 */
export function euroSaleRefusal(foreignPrice: unknown, rate: unknown): string | null {
  const price = historyImportAmount(foreignPrice);
  const perEuro = historyImportAmount(rate);
  if (!price || !perEuro) return SALE_EURO_COLUMNS_MESSAGE;
  if (Number(price) * Number(perEuro) < SALE_MIN_UNIT_PRICE_RIAL) return SALE_PRICE_TOO_LOW_MESSAGE(String(Math.round(Number(price) * Number(perEuro))));
  return null;
}

/** «قیمت یورویی» (or any policy naming the euro) */
export const isEuroPricePolicy = (policy: string): boolean => /یورو|euro|eur\b/i.test(policy);
