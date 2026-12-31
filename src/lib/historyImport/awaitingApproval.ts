import { INVOICE_APPROVAL_TEXT_MAX } from '../transactions/invoiceApproval.js';
import { toEnglishDigits } from '../../utils/persianNumber.js';
import type { StockImportRow } from './stockHistoryImport.js';
import type { ParsedStockRow } from './stockSheet.js';

/**
 * Request 23: which sales invoices of the Excel file are recorded with the mark «منتظر تأیید». The optional column «منتظر تأیید»
 * of the sheet «اقلام فاکتور» ticks an invoice beforehand, and the user ticks or clears each invoice in the preview.
 */
export interface AwaitingMark {
  awaiting: boolean;
  reason: string;
}

const YES = new Set(['بله', 'بلی', 'آره', 'دارد', 'منتظر', 'منتظر تایید', '1', 'true', 'yes', 'x', '*', '✓', '✔', '+']);
const NO = new Set(['', 'خیر', 'نه', 'ندارد', '0', 'false', 'no', '-', '—', '✗', '✘', 'نیست', 'تایید', 'تایید شد', 'تایید شده', 'تایید شده است', 'قطعی', 'قطعی شد', 'قطعی شده', 'قطعی است', 'ok']);

/** One cell of the column: a yes, a no, or a text, which is a yes with its reason */
export function awaitingMarkOf(cell: string): AwaitingMark {
  const key = toEnglishDigits(cell).replace(/[‌\s]+/g, ' ').replace(/ي/g, 'ی').replace(/أ/g, 'ا').trim().toLowerCase();
  if (NO.has(key)) return { awaiting: false, reason: '' };
  return { awaiting: true, reason: YES.has(key) ? '' : cell.trim().slice(0, INVOICE_APPROVAL_TEXT_MAX) };
}

/** The mark the file gives each invoice: a yes in any line of it, with the first reason written */
export function sheetAwaitingMarks(rows: readonly ParsedStockRow[]): Map<string, AwaitingMark> {
  const marks = new Map<string, AwaitingMark>();
  for (const row of rows) {
    if (row.shape !== 'sales' || !row.invoiceRef) continue;
    const seen = marks.get(row.invoiceRef) ?? { awaiting: false, reason: '' };
    const mark = awaitingMarkOf(row.awaitingText);
    marks.set(row.invoiceRef, { awaiting: seen.awaiting || mark.awaiting, reason: seen.reason || mark.reason });
  }
  return marks;
}

/** The rows as they are sent: each sales line carries the mark of its invoice */
export function withAwaitingMarks(rows: readonly StockImportRow[], markOf: (invoiceRef: string) => AwaitingMark): StockImportRow[] {
  return rows.map(row => {
    if (row.kind !== 'sale' || !row.invoiceRef) return row;
    const { awaiting, reason } = markOf(row.invoiceRef);
    return awaiting ? { ...row, awaitingApproval: true, ...(reason.trim() ? { awaitingReason: reason.trim() } : {}) } : row;
  });
}
