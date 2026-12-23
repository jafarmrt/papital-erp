/**
 * v12: a document voided after its day was locked stays in the report of its own month and is taken back in the month of the
 * void, on a line of its own (`src/services/reports/countedDocuments.ts`). The words the sales, purchase and VAT reports use.
 */
export const LOCKED_VOID_LABEL = 'ابطال سند ماه قفل‌شده';

export const LOCKED_VOID_NOTE = 'سندی که پس از قفل شدن حساب‌های روزش باطل شده، در همان روز می‌ماند و در روز ابطال کم می‌شود.';
