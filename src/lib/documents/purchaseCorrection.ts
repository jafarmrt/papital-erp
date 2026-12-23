/**
 * v12: the price of a receipt or purchase corrected after its goods entered the stock. The contract of the three answers of
 * `/documents/:id/price-corrections` (the sheet, the preview and the recorded correction), shared with the window of the
 * document page. Prices and `amount` are in the currency of the document, every other amount in rials.
 */
export const PURCHASE_CORRECTION_PERMISSION = 'accounting.purchase_correction';

/** The document types whose lines have a purchase price */
export const PURCHASE_CORRECTION_TYPES: readonly string[] = ['receipt', 'purchase'];

/** A stock count: the goods it found without a cost get their first cost by the same correction, owed to nobody */
export const COUNT_DOCUMENT_TYPE = 'audit';
export const PRICE_CORRECTION_TYPES: readonly string[] = [...PURCHASE_CORRECTION_TYPES, COUNT_DOCUMENT_TYPE];

/** `document_type` of the Kardex row that carries the stock's share */
export const PRICE_CORRECTION_KARDEX_TYPE = 'price_correction';

export interface PurchaseCorrectionLineInput {
  documentItemId: number;
  unitPrice: number | string;
  /** the discount of the whole line, as on the document */
  discount: number | string;
  /** a line without a price that was really donated goods */
  donated?: boolean;
}

export interface PurchaseCorrectionInput {
  /** the version of the document the user saw */
  version: number;
  date?: string;
  reason: string;
  lines: PurchaseCorrectionLineInput[];
}

export interface PurchaseCorrectionSheetLine {
  documentItemId: number;
  itemId: number;
  itemCode: string;
  itemName: string;
  unit: string;
  quantity: number;
  /** as the document was issued */
  issuedUnitPrice: number;
  issuedDiscount: number;
  /** after the corrections so far */
  unitPrice: number;
  discount: number;
  donated: boolean;
  /** the first day a correction of this line may take: neither the document nor a movement of its goods stands after it */
  earliestDate: string;
}

export interface PurchaseCorrectionRecord {
  id: number;
  date: string;
  reason: string;
  amount: number;
  goodsRial: number;
  stockRial: number;
  voucherId: number | null;
  voucherNumber: number | null;
  voucherStatus: string | null;
  createdByName: string;
  createdAt: string;
  lines: Array<{ documentItemId: number; itemName: string; oldUnitPrice: number; oldDiscount: number; newUnitPrice: number; newDiscount: number; donated: boolean }>;
}

export interface PurchaseCorrectionSheet {
  documentId: number;
  refNumber: string;
  /** a stock count: its lines are the goods it found without a cost */
  isCount: boolean;
  date: string;
  partyName: string;
  currency: string;
  exchangeRate: number;
  version: number;
  lines: PurchaseCorrectionSheetLine[];
  corrections: PurchaseCorrectionRecord[];
}

/** Where a part of the difference goes: the goods in stock, or a use of those that left */
export interface PurchaseCorrectionPart { title: string; amount: number }

export interface PurchaseCorrectionPreview {
  /** what the supplier (or the party of a cost) is owed more, or less with a minus */
  amount: number;
  currency: string;
  goodsRial: number;
  stockRial: number;
  /** the parts of the goods that left, the largest first */
  used: PurchaseCorrectionPart[];
  /** goods that were taken for donated: their income goes back, or comes */
  donatedRial: number;
  /** goods a stock count found: what the surplus of the count is worth more, or less with a minus */
  foundRial: number;
  items: Array<{ itemId: number; itemName: string; unit: string; stockQuantity: number; averageBefore: number; averageAfter: number }>;
}
