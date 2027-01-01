import { amountDecimalsOf } from '../currencyScale.js';
import { fin, type FinancialDecimal } from '../financialDecimal.js';
import { percentDiscountOf, shownDiscountPercent } from '../transactions/discountPercent.js';
import type { SalesCorrectionInput, SalesCorrectionLineInput, SalesCorrectionSheet, SalesCorrectionSheetLine } from './salesCorrection.js';

/** v12 request 9: the form of «اصلاح قیمت فروش»: each line starts at its price now, and only the changed ones go to the server */
export interface SalesLineDraft {
  documentItemId: number;
  unitPrice: number;
  discount: number;
  /** v12 evaluation: the percent of the price the discount is, as it was written or given here: it follows another price */
  discountPercent: number | null;
}
export interface SalesCorrectionDraft { lines: SalesLineDraft[]; date: string; reason: string }

const REASON_MIN = 3;

/** The quantity the price of a line is of: as it was written, in the second unit too */
const pricedQuantity = (line: SalesCorrectionSheetLine | undefined): number => line?.enteredQuantity ?? line?.quantity ?? 0;

const draftLine = (sheet: SalesCorrectionSheet, line: SalesCorrectionSheetLine, unitPrice: number, discount: number): SalesLineDraft => ({
  documentItemId: line.documentItemId, unitPrice, discount,
  discountPercent: shownDiscountPercent({ quantity: pricedQuantity(line), unitPrice, discount, discountPercent: line.discountPercent }, sheet.currency),
});

export const draftOfSalesSheet = (sheet: SalesCorrectionSheet, today: string): SalesCorrectionDraft => ({
  lines: sheet.lines.map(line => draftLine(sheet, line, line.unitPrice, line.discount)), date: today, reason: '',
});

/** A computed price or discount: whole rials, and every stored decimal of another currency */
const rounded = (amount: FinancialDecimal, sheet: SalesCorrectionSheet): number => amount.round(amountDecimalsOf(sheet.currency)).toNumber();

const discountOfPercent = (sheet: SalesCorrectionSheet, documentItemId: number, unitPrice: number, percent: number): number =>
  percentDiscountOf(pricedQuantity(sheet.lines.find(l => l.documentItemId === documentItemId)), unitPrice, percent, sheet.currency).toNumber();

/** A field of a line: another price moves a discount that is a percent of it, and a discount typed here is no percent any more */
export const withLineField = (sheet: SalesCorrectionSheet, draft: SalesCorrectionDraft, documentItemId: number, field: 'unitPrice' | 'discount', amount: number): SalesCorrectionDraft => ({
  ...draft, lines: draft.lines.map(own => {
    if (own.documentItemId !== documentItemId || own[field] === amount) return own;
    if (field === 'discount') return { ...own, discount: amount, discountPercent: null };
    return { ...own, unitPrice: amount, ...(own.discountPercent === null ? {} : { discount: discountOfPercent(sheet, documentItemId, amount, own.discountPercent) }) };
  }),
});

/** One discount percent for every line, of the price written now; it takes the place of the discount the line had */
export const withDiscountPercent = (sheet: SalesCorrectionSheet, draft: SalesCorrectionDraft, percent: string): SalesCorrectionDraft => ({
  ...draft, lines: draft.lines.map(own => ({ ...own, discountPercent: Number(percent) || null, discount: discountOfPercent(sheet, own.documentItemId, own.unitPrice, Number(percent)) })),
});

/** One factor for the price and the discount of every line as they are on the invoice now, so that using it twice is the same as once */
export const withFactor = (sheet: SalesCorrectionSheet, draft: SalesCorrectionDraft, factor: string): SalesCorrectionDraft => ({
  ...draft, lines: draftOfSalesSheet(sheet, draft.date).lines.map(now => {
    const unitPrice = rounded(fin(now.unitPrice).multiply(factor), sheet);
    const discount = now.discountPercent === null ? rounded(fin(now.discount).multiply(factor), sheet) : discountOfPercent(sheet, now.documentItemId, unitPrice, now.discountPercent);
    return { ...now, unitPrice, discount };
  }),
});

/** The lines put back to the price the invoice was issued with */
export const backToIssuedPrices = (sheet: SalesCorrectionSheet, draft: SalesCorrectionDraft): SalesCorrectionDraft => ({
  ...draft, lines: sheet.lines.map(line => draftLine(sheet, line, line.issuedUnitPrice, line.issuedDiscount)),
});

export function changedSalesLines(sheet: SalesCorrectionSheet, draft: SalesCorrectionDraft): SalesCorrectionLineInput[] {
  return draft.lines.flatMap(own => {
    const now = sheet.lines.find(l => l.documentItemId === own.documentItemId);
    if (!now || (fin(own.unitPrice).equals(now.unitPrice) && fin(own.discount).equals(now.discount))) return [];
    const { documentItemId, unitPrice, discount } = own;
    return [{ documentItemId, unitPrice, discount, ...(now.enteredUnit ? { enteredUnit: now.enteredUnit } : {}) }];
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
