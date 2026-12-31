import { amountDecimalsOf } from '../currencyScale.js';
import { fin, type FinancialDecimal } from '../financialDecimal.js';
import type { SalesCorrectionInput, SalesCorrectionLineInput, SalesCorrectionSheet } from './salesCorrection.js';

/** v12 request 9: the form of «اصلاح قیمت فروش»: each line starts at its price now, and only the changed ones go to the server */
export interface SalesLineDraft { documentItemId: number; unitPrice: number; discount: number }
export interface SalesCorrectionDraft { lines: SalesLineDraft[]; date: string; reason: string }

const REASON_MIN = 3;

export const draftOfSalesSheet = (sheet: SalesCorrectionSheet, today: string): SalesCorrectionDraft => ({
  lines: sheet.lines.map(({ documentItemId, unitPrice, discount }) => ({ documentItemId, unitPrice, discount })), date: today, reason: '',
});

/** A computed price or discount: whole rials, and every stored decimal of another currency */
const rounded = (amount: FinancialDecimal, sheet: SalesCorrectionSheet): number => amount.round(amountDecimalsOf(sheet.currency)).toNumber();

/** One discount percent for every line, of the price written now; it takes the place of the discount the line had */
export const withDiscountPercent = (sheet: SalesCorrectionSheet, draft: SalesCorrectionDraft, percent: string): SalesCorrectionDraft => ({
  ...draft, lines: draft.lines.map(own => {
    const line = sheet.lines.find(l => l.documentItemId === own.documentItemId);
    const quantity = line?.enteredQuantity ?? line?.quantity ?? 0;
    return { ...own, discount: rounded(fin(quantity).multiply(own.unitPrice).multiply(percent).divide(100, 8), sheet) };
  }),
});

/** One factor for the price and the discount of every line as they are on the invoice now, so that using it twice is the same as once */
export const withFactor = (sheet: SalesCorrectionSheet, draft: SalesCorrectionDraft, factor: string): SalesCorrectionDraft => ({
  ...draft, lines: sheet.lines.map(l => ({ documentItemId: l.documentItemId, unitPrice: rounded(fin(l.unitPrice).multiply(factor), sheet), discount: rounded(fin(l.discount).multiply(factor), sheet) })),
});

/** The lines put back to the price the invoice was issued with */
export const backToIssuedPrices = (sheet: SalesCorrectionSheet, draft: SalesCorrectionDraft): SalesCorrectionDraft => ({
  ...draft, lines: sheet.lines.map(l => ({ documentItemId: l.documentItemId, unitPrice: l.issuedUnitPrice, discount: l.issuedDiscount })),
});

export function changedSalesLines(sheet: SalesCorrectionSheet, draft: SalesCorrectionDraft): SalesCorrectionLineInput[] {
  return draft.lines.flatMap(own => {
    const now = sheet.lines.find(l => l.documentItemId === own.documentItemId);
    if (!now || (fin(own.unitPrice).equals(now.unitPrice) && fin(own.discount).equals(now.discount))) return [];
    return [{ ...own, ...(now.enteredUnit ? { enteredUnit: now.enteredUnit } : {}) }];
  });
}

export const salesCorrectionInput = (sheet: SalesCorrectionSheet, draft: SalesCorrectionDraft): SalesCorrectionInput => ({
  version: sheet.version, date: draft.date, reason: draft.reason.trim(), lines: changedSalesLines(sheet, draft),
});

export function percentBlock(text: string): string | null {
  return text === '' || fin(text).isNegative() || fin(text).greaterThan(100) ? 'درصد تخفیف را از ۰ تا ۱۰۰ بنویسید.' : null;
}

export function factorBlock(text: string): string | null {
  return text === '' || !fin(text).isPositive() ? 'ضریب باید بیشتر از صفر باشد (مثلاً ۱٫۱ یعنی ده درصد گران‌تر).' : null;
}

/** What the user still has to fill in before the preview (`record` false) or the record; null when nothing */
export function salesCorrectionBlock(sheet: SalesCorrectionSheet, draft: SalesCorrectionDraft, { record }: { record: boolean }): string | null {
  if (changedSalesLines(sheet, draft).length === 0) return 'هنوز هیچ قیمتی عوض نشده است.';
  if (!draft.date) return 'تاریخ اصلاح را انتخاب کنید.';
  return record && draft.reason.trim().length < REASON_MIN ? 'دلیل اصلاح را بنویسید (دست‌کم ۳ حرف).' : null;
}
