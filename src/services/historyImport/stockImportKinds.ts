import { CONVERSION_TYPE } from '../../lib/documents/documentDirection.js';
import type { StockImportKind } from '../../lib/historyImport/stockHistoryImport.js';

/** The Kardex row a kind writes: its direction and document type, for the duplicate check against the books. */
const KARDEX_OF: Record<StockImportKind, { type: 'in' | 'out'; documentType: string }> = {
  opening: { type: 'in', documentType: 'audit' },
  purchase: { type: 'in', documentType: 'receipt' },
  production: { type: 'in', documentType: 'production_receipt' },
  transfer: { type: 'out', documentType: 'transfer' },
  consumption: { type: 'out', documentType: 'remittance' },
  waste: { type: 'out', documentType: 'waste' },
  conversion_out: { type: 'out', documentType: CONVERSION_TYPE },
  conversion_in: { type: 'in', documentType: CONVERSION_TYPE },
  sale: { type: 'out', documentType: 'invoice' },
  return: { type: 'in', documentType: 'return' },
};

/**
 * v12: before the conversion was a document of its own, what a «تبدیل» row consumed was a consumption remittance and what it made
 * was entered as a production, so a conversion imported that way is found as already recorded too
 */
const BOOKED_BEFORE_AS: Partial<Record<StockImportKind, string>> = { conversion_out: 'remittance', conversion_in: 'production_receipt' };

/** The Kardex rows a kind may already stand as in the books */
export function kardexRowsOf(kind: StockImportKind): Array<{ type: 'in' | 'out'; documentType: string }> {
  const now = KARDEX_OF[kind];
  const before = BOOKED_BEFORE_AS[kind];
  return before ? [now, { type: now.type, documentType: before }] : [now];
}

export const DOC_TYPE_OF: Partial<Record<StockImportKind, string>> = {
  purchase: 'receipt',
  production: 'production_receipt',
  consumption: 'remittance',
  waste: 'waste',
  sale: 'invoice',
  return: 'return',
};

export const DOC_TITLE_OF: Partial<Record<StockImportKind, string>> = {
  purchase: 'رسید خرید',
  production: 'رسید تولید',
  consumption: 'حواله مصرف',
  waste: 'سند ضایعات',
  sale: 'فاکتور فروش',
  return: 'برگشت از فروش',
};

export const KIND_TITLE: Record<StockImportKind, string> = {
  opening: 'موجودی اولیه', purchase: 'رسید خرید', production: 'رسید تولید', consumption: 'حواله مصرف', waste: 'سند ضایعات', transfer: 'انتقال بین انبارها',
  conversion_out: 'تبدیل کالا', conversion_in: 'تبدیل کالا', sale: 'فاکتور فروش قطعی', return: 'برگشت از فروش قطعی',
};
