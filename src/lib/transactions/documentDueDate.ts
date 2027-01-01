import { fin, type DecimalValue } from '../financialDecimal.js';

/**
 * v12 (full review fixes, package 11): «مهلت پرداخت» of a sales or purchase document (`documents.due_date`), the day it is to be
 * paid by. It is optional, and a document without one is never overdue. It moves no amount, stock or voucher and closes nothing:
 * the ages of the aging report are still counted from the document's own day, and the overdue part stands beside them.
 */
export const DUE_DATE_DOCUMENT_TYPES = ['invoice', 'proforma', 'receipt', 'purchase'] as const;

export function takesDueDate(docType: string | null | undefined): boolean {
  return (DUE_DATE_DOCUMENT_TYPES as readonly string[]).includes(docType ?? '');
}

export const DUE_DATE_LABEL = 'مهلت پرداخت';
export const OVERDUE_LABEL = 'سررسید گذشته';

/** The document types whose own amount is owed once they are final; a proforma owes nothing before that */
export const OVERDUE_DOCUMENT_TYPES = ['invoice', 'receipt', 'purchase'] as const;

export interface DueDocument {
  type?: string | null;
  status?: string | null;
  dueDate?: string | null;
  remainingAmount?: DecimalValue | null;
}

/** A rest this small is settled, the rule of `settlementStatus` */
const SETTLED_WITHIN = 0.01;

const DAY_MS = 86_400_000;

/** Whole days from one ISO day to another; negative when `to` is earlier */
export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS);
}

/** The due day of an invoice of this day by the payment days of its customer (`src/lib/customers/paymentDays.ts`); '' without them */
export function defaultDueDay(documentDay: string, paymentDays: number | null | undefined): string {
  const day = documentDay.slice(0, 10);
  if (paymentDays === null || paymentDays === undefined || !isDueDay(day)) return '';
  return new Date(Date.parse(`${day}T00:00:00Z`) + paymentDays * DAY_MS).toISOString().slice(0, 10);
}

/** A final document that still has an unpaid part after its due day. The due day itself is still in time. */
export function isOverdue(doc: DueDocument, todayIso: string): boolean {
  return Boolean(doc.dueDate)
    && String(doc.dueDate) < todayIso
    && doc.status === 'final'
    && (OVERDUE_DOCUMENT_TYPES as readonly string[]).includes(doc.type ?? '')
    && fin(doc.remainingAmount ?? 0).greaterThan(SETTLED_WITHIN);
}

/** Whether a chosen due day is a day of the calendar; the field keeps what was typed as it is while it is none («1405-12-30» is no ISO day of ours) */
export function isDueDay(dueDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate < '1900') return false;
  const at = new Date(`${dueDate}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(dueDate);
}

export const UNREADABLE_DUE_DAY = 'مهلت پرداخت را کامل و به شکل ۱۴۰۵/۱۱/۰۵ بنویسید یا از تقویم انتخاب کنید.';

/** A due day is a whole day and never before the day of its document (an ISO day) */
export function dueDateError(dueDate: string | null | undefined, documentDay: string | null | undefined): string | null {
  if (!dueDate) return null;
  if (!isDueDay(dueDate)) return UNREADABLE_DUE_DAY;
  if (!documentDay) return null;
  return dueDate < documentDay.slice(0, 10) ? 'مهلت پرداخت نمی‌تواند پیش از تاریخ خود سند باشد.' : null;
}
