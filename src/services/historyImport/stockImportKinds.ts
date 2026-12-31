import { CONVERSION_TYPE } from '../../lib/documents/documentDirection.js';
import type { StockImportKind } from '../../lib/historyImport/stockHistoryImport.js';

/** The Kardex row a kind writes: its direction and document type, for the duplicate check against the books. */
export const KARDEX_OF: Record<StockImportKind, { type: 'in' | 'out'; documentType: string }> = {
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
