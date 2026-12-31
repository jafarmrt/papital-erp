import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import type { Notice } from '../notifications/notificationNotices.js';
import { isDueDay } from '../transactions/documentDueDate.js';
import { isReservingDocument, RESERVING_DOCUMENT_TYPES } from './reservingDocuments.js';

/**
 * v12 evaluation: «معتبر تا» of a sales proforma (`documents.valid_until`), the last day it holds its goods. It is optional,
 * and a proforma without one holds them without an end, as every proforma did before. When the day passes, the proforma stays
 * as it is and only its reservation ends: a later day holds the goods again, and it can still be finalized while there is stock.
 */
export const VALID_UNTIL_LABEL = 'معتبر تا';
export const PROFORMA_EXPIRED_LABEL = 'اعتبار گذشته';

export const UNREADABLE_VALID_DAY = '«معتبر تا» را کامل و به شکل ۱۴۰۵/۱۱/۰۵ بنویسید یا از تقویم انتخاب کنید.';

const OPEN_STATUSES = ['draft', 'proforma'];

/** A sales document that is not final yet: a proforma, or its draft */
export function takesValidUntil(docType: string | null | undefined, status: string | null | undefined): boolean {
  return (RESERVING_DOCUMENT_TYPES as readonly string[]).includes(docType ?? '') && OPEN_STATUSES.includes(status ?? '');
}

export interface ValidDocument {
  type?: string | null;
  status?: string | null;
  validUntil?: string | null;
}

/** The proforma holds no goods any more: its last day is before today (an ISO day) */
export function isProformaExpired(doc: ValidDocument, todayIso: string): boolean {
  return Boolean(doc.validUntil) && String(doc.validUntil) < todayIso && isReservingDocument(doc.type, doc.status);
}

/** The last valid day is a whole day and never before the day of the proforma */
export function validUntilError(validUntil: string | null | undefined, documentDay: string | null | undefined): string | null {
  if (!validUntil) return null;
  if (!isDueDay(validUntil)) return UNREADABLE_VALID_DAY;
  if (!documentDay) return null;
  return validUntil < documentDay.slice(0, 10) ? '«معتبر تا» نمی‌تواند پیش از تاریخ خود پیش‌فاکتور باشد.' : null;
}

function addDays(isoDay: string, days: number): string {
  const day = new Date(`${isoDay}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

/** The day the form proposes for a new proforma: this many days after its own day; '' when the setting is empty */
export function defaultValidUntil(documentDay: string, days: number | null): string {
  return days === null || !isDueDay(documentDay.slice(0, 10)) ? '' : addDays(documentDay.slice(0, 10), days);
}

export const PROFORMA_EXPIRED_NOTICE = 'proforma_expired';
/** The notices of a new day go out from this hour of the business day, not at midnight */
export const PROFORMA_EXPIRED_FROM_HOUR = 8;
/** A day the server was off on is still told this many days later */
export const PROFORMA_EXPIRED_LATE_DAYS = 7;

/** The last valid days whose end is told on this day */
export function proformaExpiryWindow(todayIso: string): { from: string; to: string } {
  return { from: addDays(todayIso, -PROFORMA_EXPIRED_LATE_DAYS), to: addDays(todayIso, -1) };
}

/** The list of documents opens this one («/invoices?document=…»); the day makes the notice of an extended proforma its own */
export function proformaExpiredLink(documentId: number, validUntil: string): string {
  return `/invoices?document=${documentId}&until=${validUntil}`;
}

/** The bell's text: the proforma's number and day, never its amount or its buyer */
export function proformaExpiredNotice(doc: { refNumber: string; validUntil: string }): Notice {
  const day = toPersianDigits(isoToJalaliDate(doc.validUntil) || doc.validUntil);
  return {
    title: 'اعتبار پیش‌فاکتور تمام شد',
    message: `پیش‌فاکتور شمارهٔ ${toPersianDigits(doc.refNumber)} تا ${day} معتبر بود و کالای آن آزاد شد. اگر خریدار هنوز می‌خواهد، «${VALID_UNTIL_LABEL}» را به روز تازه‌ای ببرید؛ وگرنه آن را لغو کنید.`,
  };
}
