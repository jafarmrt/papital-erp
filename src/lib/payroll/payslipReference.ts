import { isoToJalaliDate, JALALI_MAX_YEAR, JALALI_MIN_YEAR, JALALI_MONTH_NAMES } from '../../utils/calendarDate.js';
import { purchaseRefKey } from '../treasury/purchaseRef.js';

/**
 * v12 request 27: the payslip a wages row of the treasury Excel names in «شماره مرجع-فاکتور»: its number («PAY-12») or the
 * month its period ends in («آذر», «آذر ۱۴۰۵», «1405/09»). A month without a year is the last one of that name up to the day
 * of the payment. Anything else, a bare number too, names none: the cell also holds the tracking numbers of banks.
 */
export type PayslipReference = { kind: 'number'; payrollNumber: string } | { kind: 'month'; month: string };

const monthKey = (year: number, month: number): string | null =>
  (year >= JALALI_MIN_YEAR && year < JALALI_MAX_YEAR && month >= 1 && month <= 12 ? `${year}/${String(month).padStart(2, '0')}` : null);

/** The marks that set the direction of a text (a number copied from the app carries them), and the dashes that look like «-» */
const clean = (text: string) => text.replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\u2010-\u2015\u2212]/g, '-');
/** The names are compared as the cells are: without spaces, and with «ا» for «آ» */
const nameOf = (text: string) => purchaseRefKey(clean(text)).replace(/آ/g, 'ا');
const MONTHS = JALALI_MONTH_NAMES.map(nameOf);
const WORDS = '(?:فیش|حقوقی|حقوق|دستمزد|شماره|ماه)*';
const NUMBER = new RegExp(`^${WORDS}pay[-_]?0*([1-9]\\d*)$`);
const NAMED_MONTH = new RegExp(`^${WORDS}(${MONTHS.join('|')})(?:ماه)?(?:سال)?(?:[-/]?(\\d{4}))?$`);

export function payslipReferenceOf(cell: string | null | undefined, paidOn: string): PayslipReference | null {
  // two numbers beside each other are not one number
  if (/[0-9۰-۹٠-٩][\s\u200c]+[0-9۰-۹٠-٩]/.test(clean(cell ?? ''))) return null;
  const text = nameOf(cell ?? '');
  const number = NUMBER.exec(text);
  if (number) return { kind: 'number', payrollNumber: `PAY-${number[1]}` };
  const written = /^(\d{4})[-/](\d{1,2})$/.exec(text);
  if (written) {
    const month = monthKey(Number(written[1]), Number(written[2]));
    return month ? { kind: 'month', month } : null;
  }
  const named = NAMED_MONTH.exec(text);
  if (!named) return null;
  const at = MONTHS.indexOf(named[1]) + 1;
  const [paidYear, paidMonth] = isoToJalaliDate(paidOn).split('/').map(Number);
  const month = monthKey(named[2] ? Number(named[2]) : at <= paidMonth ? paidYear : paidYear - 1, at);
  return month ? { kind: 'month', month } : null;
}

/**
 * A cell that names no payslip by the rule above but reads like one: «PAY-12 و PAY-13», «آذر و دی», «09/1405». The row is paid
 * as one with an empty cell, so the preview has to say that the cell was not understood.
 */
export function looksLikePayslipReference(cell: string | null | undefined): boolean {
  const text = nameOf(cell ?? '');
  const words = clean(cell ?? '').split(/[^\p{L}\u200c]+/u).map(word => nameOf(word).replace(/ماه$/, ''));
  return /(?:pay|فیشحقوقی)[^a-z\d]*\d/.test(text) || /(?:^|\D)1[34]\d\d[-/]\d|\d[-/]1[34]\d\d(?:\D|$)/.test(text) || words.some(word => MONTHS.includes(word));
}

/** The month a payslip is for: the one its period ends in, as `YYYY/MM` */
export const payslipMonth = (endDate: string): string => isoToJalaliDate(endDate).slice(0, 7);
