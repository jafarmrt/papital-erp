import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { documentTypeTitle } from '../documents/documentTypeTitles.js';
import { rangeMeta, type ReportCell, type ReportSheet } from './reportExport.js';
import type { ReportRange } from './reportPeriods.js';

/**
 * v12: the line «هم‌خوانی با دفتر کل» of the sales and the purchase report, and the voided documents behind a difference.
 *
 * A report takes a voided document out of the day of the document, while the general ledger keeps that day and writes the
 * reversal on the day of the void. So a document voided in a later month makes the report of both months differ from the
 * ledger, and it is in no list of documents any more; these are listed here with what the ledger of the range holds of them.
 */

export interface LedgerCheckVoucher {
  number: number | string;
  status: string;
  /** ISO day */
  date: string;
}

export interface VoidedLedgerDocument {
  id: number;
  /** type code of the document (`invoice`, `return`, `receipt`, …) */
  type: string;
  refNumber: string;
  party: string | null;
  /** the day of the document, ISO */
  date: string;
  /** the day it was voided, ISO */
  voidedOn: string | null;
  /** what the ledger of the range holds of it, in the sign of the report: its voucher, less the reversal */
  ledger: string;
  vouchers: LedgerCheckVoucher[];
}

export interface ReportLedgerCheck {
  /** the figure of the report the ledger is compared with */
  reportNet: string;
  /** the same in the ledger, approved and permanent vouchers */
  approved: string;
  /** the same, draft vouchers */
  draft: string;
  ledgerTotal: string;
  /** report less ledger */
  difference: string;
  accounts: Array<{ code: string; name: string }>;
  voided: {
    /** the largest ones */
    rows: VoidedLedgerDocument[];
    rowCount: number;
    /** the part of `difference` they make */
    difference: string;
  };
  /** the part of `difference` that is left */
  unexplained: string;
  /** a difference up to this is rounding: the ledger rounds the amount and the rials of every foreign row */
  tolerance: number;
}

export type LedgerCheckUnavailable = 'no_access' | 'filtered';

/** voided documents on the page; the Excel file has all of them */
export const LEDGER_CHECK_VOIDED_LIMIT = 20;

/** a final sales document of the old kind keeps the type `proforma` and is an invoice */
const DOCUMENT_TITLES: Readonly<Record<string, string>> = { proforma: 'فاکتور فروش', return: 'برگشت از فروش', receipt: 'رسید خرید', purchase: 'سند خرید', purchase_return: 'برگشت از خرید' };

export const voidedDocumentTitle = (row: Pick<VoidedLedgerDocument, 'type' | 'refNumber'>): string =>
  `${DOCUMENT_TITLES[row.type] ?? documentTypeTitle(row.type)} ${toPersianDigits(row.refNumber)}`;

export const ledgerCheckDay = (iso: string | null): string => (iso ? toPersianDigits(isoToJalaliDate(iso)) : '—');

/** «۱۲ (پیش‌نویس)، ۱۵» */
export const ledgerCheckVouchers = (vouchers: LedgerCheckVoucher[]): string =>
  vouchers.map(v => `${toPersianDigits(String(v.number))}${v.status === 'draft' ? ' (پیش‌نویس)' : ''}`).join('، ');

/** the Excel sheet of the voided documents; none without one. A report of one day, not of a range, gives that day (`asOf`) */
export function voidedLedgerSheets(range: ReportRange | { asOf: string }, unit: string, ledger: ReportLedgerCheck | null): ReportSheet[] {
  if (!ledger || ledger.voided.rows.length === 0) return [];
  const rows: ReportCell[][] = ledger.voided.rows.map(row => [
    voidedDocumentTitle(row), Number(row.ledger), row.party ?? '', ledgerCheckDay(row.date), ledgerCheckDay(row.voidedOn), ledgerCheckVouchers(row.vouchers),
  ]);
  const place = 'asOf' in range ? 'در دفتر کل تا این روز' : 'در دفتر کل این بازه';
  return [{
    name: 'سندهای باطل‌شده',
    title: `سندهای باطل‌شده ${place}`,
    meta: ['asOf' in range ? ['تاریخ گزارش', ledgerCheckDay(range.asOf)] : rangeMeta(range)],
    columns: ['سند', `${place} (${unit})`, 'طرف حساب', 'تاریخ سند', 'روز ابطال', 'سند حسابداری'],
    rows,
  }];
}
