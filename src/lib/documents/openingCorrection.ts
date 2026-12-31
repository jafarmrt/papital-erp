import type { PurchaseCorrectionPart } from './purchaseCorrection.js';

/**
 * v12: the price of an item's opening stock put right after the goods moved. The contract of the three answers of
 * `/items/:id/opening-corrections` (the sheet, the preview and the recorded correction), shared with the window that the
 * item's Kardex opens. Every price and amount is in rials; the quantities never change.
 */
export interface OpeningCorrectionLineInput {
  /** the opening row of the Kardex */
  transactionId: number;
  unitPrice: number | string;
}

export interface OpeningCorrectionInput {
  /** the version of the item the user saw: a movement or another correction since then asks to look again */
  version: number;
  date?: string;
  reason: string;
  lines: OpeningCorrectionLineInput[];
}

/** One opening row; an item has one for each warehouse it stood in */
export interface OpeningCorrectionSheetLine {
  transactionId: number;
  date: string;
  location: string;
  quantity: number;
  /** as the row was entered, and after the corrections so far */
  enteredUnitPrice: number;
  unitPrice: number;
}

export interface OpeningCorrectionRecord {
  id: number;
  date: string;
  reason: string;
  /** the change of what the opening stock is worth, and the part of it that belonged to the goods in stock */
  goodsRial: number;
  stockRial: number;
  voucherNumber: number | null;
  voucherStatus: string | null;
  createdByName: string;
  createdAt: string;
  lines: Array<{ transactionId: number; oldUnitPrice: number; newUnitPrice: number }>;
}

export interface OpeningCorrectionSheet {
  itemId: number;
  itemCode: string;
  itemName: string;
  unit: string;
  version: number;
  /** the first day a correction may take: no movement of the item stands after it */
  earliestDate: string;
  /** the day the form starts at: the same one, or the first one after it that is not closed or locked */
  startDate: string;
  lines: OpeningCorrectionSheetLine[];
  /** the newest first */
  corrections: OpeningCorrectionRecord[];
}

export interface OpeningCorrectionPreview {
  /** the change of the opening capital: what the opening stock is worth more, or less with a minus */
  goodsRial: number;
  stockRial: number;
  /** the parts of the goods that left, the largest first */
  used: PurchaseCorrectionPart[];
  stockQuantity: number;
  averageBefore: number;
  averageAfter: number;
}
