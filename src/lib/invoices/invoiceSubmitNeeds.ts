/**
 * v12 evaluation: what the invoice form still waits for, said beside its button. Before, «ثبت و صدور فاکتور» was off without a
 * word, and a missing buyer showed only after the press.
 */
export interface InvoiceFormState {
  hasBuyer: boolean;
  lineCount: number;
  /** a chosen item that was not added to the lines yet */
  itemWaiting: boolean;
  /** the rate of a foreign currency is missing (`exchangeRateError`) */
  rateMissing: boolean;
  canRecord: boolean;
}

export const NO_RECORD_PERMISSION = 'برای ثبت فاکتور یا پیش‌فاکتور مجوز «صدور فاکتور و پیش‌فاکتور» لازم است.';

/** The text beside the button, or null when nothing is missing */
export function invoiceSubmitNeeds({ hasBuyer, lineCount, itemWaiting, rateMissing, canRecord }: InvoiceFormState): string | null {
  if (!canRecord) return NO_RECORD_PERMISSION;
  const needs = [
    ...(hasBuyer ? [] : ['خریدار']),
    ...(lineCount > 0 ? [] : ['دست‌کم یک کالا']),
    ...(rateMissing ? ['نرخ تسعیر'] : []),
  ];
  if (needs.length === 0) return null;
  const list = needs.length === 1 ? needs[0] : `${needs.slice(0, -1).join('، ')} و ${needs[needs.length - 1]}`;
  const hint = lineCount === 0 && itemWaiting ? ' کالای انتخاب‌شده هنوز به فهرست افزوده نشده است.' : '';
  return `${list} لازم است.${hint}`;
}
