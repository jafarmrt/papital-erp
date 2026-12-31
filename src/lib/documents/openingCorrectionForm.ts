import { fin } from '../financialDecimal.js';
import type { OpeningCorrectionInput, OpeningCorrectionLineInput, OpeningCorrectionRecord, OpeningCorrectionSheet } from './openingCorrection.js';
import { CORRECTION_REASON_MIN } from './priceCorrectionForm.js';

/** v12: the form of «اصلاح بهای موجودی اولیه»: each opening row starts at its price now, and only the changed ones are sent */
export interface OpeningCorrectionDraft { lines: Array<{ transactionId: number; unitPrice: number }>; date: string; reason: string }

/**
 * The day starts at the last movement of the item (or the first open day after it), not at today: once recorded, nothing before that day can be entered for the
 * item, so a history that is still being entered goes on from there.
 */
export const draftOfOpening = (sheet: OpeningCorrectionSheet): OpeningCorrectionDraft => ({
  lines: sheet.lines.map(({ transactionId, unitPrice }) => ({ transactionId, unitPrice })), date: sheet.startDate, reason: '',
});

export const changedOpeningLines = (sheet: OpeningCorrectionSheet, draft: OpeningCorrectionDraft): OpeningCorrectionLineInput[] =>
  draft.lines.filter(own => sheet.lines.some(now => now.transactionId === own.transactionId && !fin(own.unitPrice).equals(now.unitPrice)));

export const openingCorrectionInput = (sheet: OpeningCorrectionSheet, draft: OpeningCorrectionDraft): OpeningCorrectionInput => ({
  version: sheet.version, date: draft.date, reason: draft.reason.trim(), lines: changedOpeningLines(sheet, draft),
});

/** What stops the preview, and with `recording` the record too; null when nothing does */
export function openingBlock(sheet: OpeningCorrectionSheet, draft: OpeningCorrectionDraft, recording: boolean): string | null {
  const changed = changedOpeningLines(sheet, draft);
  if (changed.length === 0) return 'هنوز هیچ قیمتی عوض نشده است.';
  if (changed.some(line => !fin(line.unitPrice).isPositive())) return 'قیمت درست هر واحد را بیشتر از صفر بنویسید.';
  if (!draft.date) return 'تاریخ اصلاح را انتخاب کنید.';
  return recording && draft.reason.trim().length < CORRECTION_REASON_MIN ? 'دلیل اصلاح را بنویسید (دست‌کم ۳ حرف).' : null;
}

/** Only the last correction goes back in one step, and only to a price above zero */
export const canGoBack = (sheet: OpeningCorrectionSheet, record: OpeningCorrectionRecord): boolean =>
  sheet.corrections[0]?.id === record.id && record.lines.every(line => fin(line.oldUnitPrice).isPositive());

/** The rows of that correction at the price they had before it; going back is one more correction, with its own day and voucher */
export const backBefore = (sheet: OpeningCorrectionSheet, draft: OpeningCorrectionDraft, record: OpeningCorrectionRecord): OpeningCorrectionDraft => ({
  ...draft,
  lines: sheet.lines.map(({ transactionId, unitPrice }) => ({
    transactionId, unitPrice: record.lines.find(line => line.transactionId === transactionId)?.oldUnitPrice ?? unitPrice,
  })),
  reason: draft.reason || 'برگرداندن اصلاح قبلی',
});
