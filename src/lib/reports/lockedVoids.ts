import { formatPersianNumber } from '../../utils/persianNumber.js';

/**
 * v12: a document voided after its day was locked stays in the report of its own month and is taken back in the month of the
 * void, on a line of its own (`src/services/reports/countedDocuments.ts`). The words the sales, purchase and VAT reports use.
 */
export const LOCKED_VOID_LABEL = 'ابطال سند ماه قفل‌شده';

/** The documents of the range that a later void took back, for the page and for the head of the Excel sheets */
export const laterVoidedText = (count: number): string => `${formatPersianNumber(count)} سند این بازه بعداً باطل شده است و هنوز اینجا شمرده می‌شود`;

export const laterVoidedMeta = (totals: { laterVoidedCount: number }): Array<[string, string]> =>
  (totals.laterVoidedCount > 0 ? [['ابطال بعدی', laterVoidedText(totals.laterVoidedCount)]] : []);

export const LOCKED_VOID_NOTE = 'سندی که پس از قفل شدن حساب‌های روزش باطل شده، در همان روز می‌ماند و در روز ابطال کم می‌شود.';
