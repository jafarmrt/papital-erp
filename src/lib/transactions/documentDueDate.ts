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

/** A final document that still has an unpaid part after its due day. The due day itself is still in time. */
export function isOverdue(doc: DueDocument, todayIso: string): boolean {
  return Boolean(doc.dueDate)
    && String(doc.dueDate) < todayIso
    && doc.status === 'final'
    && (OVERDUE_DOCUMENT_TYPES as readonly string[]).includes(doc.type ?? '')
    && fin(doc.remainingAmount ?? 0).greaterThan(SETTLED_WITHIN);
}

/** A due day is never before the day of its document (both ISO days) */
export function dueDateError(dueDate: string | null | undefined, documentDay: string | null | undefined): string | null {
  if (!dueDate || !documentDay) return null;
  return dueDate < documentDay.slice(0, 10) ? 'مهلت پرداخت نمی‌تواند پیش از تاریخ خود سند باشد.' : null;
}
