import type { PurchaseCorrectionPreview } from './purchaseCorrection.js';

/**
 * v12: what a purchase costs beside its price, such as freight or unloading. The contract of `/documents/:id/purchase-costs`
 * (the sheet, the preview, the record and taking one back), shared with the window of the document page. `amount` is in the
 * cost's own currency, every other amount in rials. The preview is that of a price correction, with the cost's party as the
 * one who is owed.
 */

/** What a row of `purchase_corrections` is: another price of the lines, a cost beside it, or another price of an item's opening stock */
export type PurchaseCorrectionKind = 'price' | 'cost' | 'opening';

/** How a cost is spread over the lines: by what each line cost, or by its quantity */
export const PURCHASE_COST_BASES = ['value', 'quantity'] as const;
export type PurchaseCostBasis = typeof PURCHASE_COST_BASES[number];

export const PURCHASE_COST_BASIS_TITLES: Record<PurchaseCostBasis, string> = { value: 'به نسبت مبلغ ردیف‌ها', quantity: 'به نسبت مقدار ردیف‌ها' };

export { PURCHASE_COST_KARDEX_TYPE } from '../transactions/correctedRowTypes.js';

export interface PurchaseCostInput {
  /** the version of the document the user saw */
  version: number;
  date?: string;
  title: string;
  partyId: number;
  amount: number | string;
  currency: string;
  /** rials for one unit of a foreign currency */
  exchangeRate?: number | string;
  basis: PurchaseCostBasis;
  note?: string;
}

export interface PurchaseCostCancelInput { version: number; date?: string; reason: string }

export interface PurchaseCostRecord {
  id: number;
  title: string;
  partyId: number;
  partyName: string;
  amount: number;
  currency: string;
  exchangeRate: number;
  goodsRial: number;
  basis: PurchaseCostBasis;
  date: string;
  note: string;
  voucherNumber: number | null;
  voucherStatus: string | null;
  createdByName: string;
  /** it was taken back, on `canceledDate` for `canceledReason` */
  canceled: boolean;
  canceledDate: string | null;
  canceledReason: string | null;
  canceledByName: string | null;
  cancelVoucherNumber: number | null;
}

export interface PurchaseCostSheet {
  documentId: number;
  refNumber: string;
  version: number;
  /** the unit all priced lines share, else null: a cost is spread by quantity only over one unit */
  commonUnit: string | null;
  /** lines that take a share: those with a price */
  pricedLines: number;
  /** the first day a cost may take: neither the document nor a movement of the priced goods stands after it */
  earliestDate: string;
  /** the newest first */
  costs: PurchaseCostRecord[];
}

export type PurchaseCostPreview = PurchaseCorrectionPreview;
