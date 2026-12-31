import { fin } from '../financialDecimal.js';
import type { PurchaseCorrectionInput, PurchaseCorrectionLineInput, PurchaseCorrectionSheet, PurchaseCorrectionSheetLine } from './purchaseCorrection.js';

/** v12: the form of «اصلاح بهای خرید»: each line starts at its price now, and only the changed ones go to the server */
export interface CorrectionLineDraft { documentItemId: number; unitPrice: number; discount: number; donated: boolean }
export interface CorrectionDraft { lines: CorrectionLineDraft[]; date: string; reason: string }

export const CORRECTION_REASON_MIN = 3;

export const draftOfSheet = (sheet: PurchaseCorrectionSheet, today: string): CorrectionDraft => ({
  lines: sheet.lines.map(({ documentItemId, unitPrice, discount, donated }) => ({ documentItemId, unitPrice, discount, donated })), date: today, reason: '',
});

/** Only a line issued without a price can be marked as really donated */
export const mayBeDonated = (line: PurchaseCorrectionSheetLine): boolean =>
  !fin(line.enteredQuantity ?? line.quantity).multiply(line.issuedUnitPrice).subtract(line.issuedDiscount).isPositive();

export function changedLines(sheet: PurchaseCorrectionSheet, draft: CorrectionDraft): PurchaseCorrectionLineInput[] {
  return draft.lines.filter(own => {
    const now = sheet.lines.find(l => l.documentItemId === own.documentItemId);
    if (!now) return false;
    if (own.donated !== now.donated) return true;
    return !own.donated && !(fin(own.unitPrice).equals(now.unitPrice) && fin(own.discount).equals(now.discount));
  }).map(({ documentItemId, unitPrice, discount, donated }) => {
    if (donated) return { documentItemId, unitPrice: 0, discount: 0, donated };
    const unit = sheet.lines.find(l => l.documentItemId === documentItemId)?.enteredUnit;
    return { documentItemId, unitPrice, discount, donated, ...(unit ? { enteredUnit: unit } : {}) };
  });
}

/** The first day the correction may take: none of the changed goods has a movement after it */
export function earliestCorrectionDay(sheet: PurchaseCorrectionSheet, changed: readonly PurchaseCorrectionLineInput[]): string | null {
  const days = sheet.lines.filter(l => changed.some(c => c.documentItemId === l.documentItemId)).map(l => l.earliestDate);
  return days.length === 0 ? null : days.reduce((a, b) => (b > a ? b : a));
}

/** The lines put back to the price of the document itself */
export const backToIssued = (sheet: PurchaseCorrectionSheet, draft: CorrectionDraft): CorrectionDraft => ({
  ...draft, lines: sheet.lines.map(l => ({ documentItemId: l.documentItemId, unitPrice: l.issuedUnitPrice, discount: l.issuedDiscount, donated: l.donated && mayBeDonated(l) })),
});

export const correctionInput = (sheet: PurchaseCorrectionSheet, draft: CorrectionDraft): PurchaseCorrectionInput => ({
  version: sheet.version, date: draft.date, reason: draft.reason.trim(), lines: changedLines(sheet, draft),
});

/** What the user still has to fill in before the record; null when nothing */
export function recordBlock(draft: CorrectionDraft, changed: readonly PurchaseCorrectionLineInput[]): string | null {
  if (changed.length === 0) return 'هنوز هیچ قیمتی عوض نشده است.';
  if (!draft.date) return 'تاریخ اصلاح را انتخاب کنید.';
  return draft.reason.trim().length < CORRECTION_REASON_MIN ? 'دلیل اصلاح را بنویسید (دست‌کم ۳ حرف).' : null;
}

/** Paid beyond the corrected amount of the document, in its currency; 0 when nothing is */
export function overpaidAfter(document: { payableAmount?: number; paidAmount?: number }, change: number): number {
  const over = fin(document.paidAmount ?? 0).subtract(fin(document.payableAmount ?? 0).add(change));
  return over.isPositive() ? over.toNumber() : 0;
}
