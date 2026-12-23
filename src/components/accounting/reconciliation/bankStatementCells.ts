import { isoToJalaliDate, toEnglishDigits } from '../../../utils';
import { normalizeDateToIso } from './bankStatementMatcher';

/**
 * v12 (full review fixes, package 7): the values of a bank file's cells. Every bank writes them its own way, so a text is
 * first brought to one spelling, and a cell that can be read in two ways is not read at all: the row is then named among the
 * ones left aside instead of taking a wrong amount or day in silence.
 */

/** one spelling: Latin digits, «ی» and «ک», no direction marks, joiners, tatweel or vowel marks, plain minus and separators */
export const plainText = (value: unknown): string => toEnglishDigits(String(value ?? '').normalize('NFKC'))
  .replace(/[\u200b\u200d-\u200f\u202a-\u202e\u2066-\u2069\ufeff\u0640\u064b-\u0652]/g, '').replace(/\u200c/g, ' ')
  .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/ۀ|ة/g, 'ه').replace(/أ|إ/g, 'ا')
  .replace(/٫/g, '.').replace(/[٬،’]/g, ',').replace(/[−–—]/g, '-').trim();

/** the whole words of a header or a cell */
export const wordsOf = (value: unknown): string[] => plainText(value).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export const DEPOSIT_WORDS = new Set(['واریز', 'واریزی', 'بستانکار', 'بستانکاری', 'بس', 'ورودی', 'ورود', 'دریافت', 'دریافتی', 'credit', 'deposit', 'deposits', 'credits', 'cr', 'c']);
export const WITHDRAWAL_WORDS = new Set(['برداشت', 'برداشتی', 'بدهکار', 'بدهکاری', 'بد', 'خروجی', 'خروج', 'پرداخت', 'پرداختی', 'debit', 'withdrawal', 'withdrawals', 'debits', 'dr', 'd']);
export const someWord = (words: string[], set: ReadonlySet<string>) => words.some(w => set.has(w));

export const isBlank = (value: unknown) => value === null || value === undefined || plainText(value) === '';

/** the side a cell names («واریز», «بد», «+»), or null when it names none or both */
export function sideOf(value: unknown): 'receipt' | 'payment' | null {
  const text = plainText(value);
  if (text === '+' || text === '-') return text === '+' ? 'receipt' : 'payment';
  const words = wordsOf(value);
  const [deposit, withdrawal] = [someWord(words, DEPOSIT_WORDS), someWord(words, WITHDRAWAL_WORDS)];
  return deposit === withdrawal ? null : deposit ? 'receipt' : 'payment';
}

const NUMBER = /^(\d+(\.\d+)?|\d{1,3}(,\d{3})+(\.\d+)?|\d{1,3}(\.\d{3}){2,})$/;
/** «1.500» is one and a half to one bank and fifteen hundred to another */
const TWO_READINGS = /^[1-9]\d{0,2}\.\d{3}$/;

/** the signed number of a cell, 0 for an empty one, or null when it is filled but holds no single number */
export function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = plainText(value);
  if (text === '' || /^-+$/.test(text)) return 0;
  // only the words before and after the number go («۵۰۰۰ ریال», «۵۰۰۰ بد»); words inside it leave it unread
  const bare = text.replace(/^[\p{L}\s]+|[\p{L}\s.]+$/gu, '').replace(/\s+/g, '');
  const inner = /^\((.*)\)$/.exec(bare);
  const signed = inner ? inner[1] : bare;
  const negative = Boolean(inner) || signed.startsWith('-') || signed.endsWith('-');
  const digits = signed.replace(/^[+-]|[+-]$/g, '');
  if (!NUMBER.test(digits) || TWO_READINGS.test(digits)) return null;
  const groupedByDots = /^\d{1,3}(\.\d{3}){2,}$/.test(digits);
  const amount = Number(groupedByDots ? digits.replace(/\./g, '') : digits.replace(/,/g, ''));
  return negative ? -amount : amount;
}

/** a balance written with its side («۵۰۰۰ بد») is an overdraft when the account owes the bank */
export function balanceOf(value: unknown): number | undefined {
  if (isBlank(value)) return undefined;
  const amount = numberOf(value);
  if (amount === null) return undefined;
  return sideOf(value) === 'payment' ? -Math.abs(amount) : amount;
}

/** the digits of a tracking or cheque number; a zero alone stands for «none» */
export function digitsOf(value: unknown): string {
  const digits = plainText(value).replace(/\D/g, '');
  return /^0*$/.test(digits) ? '' : digits;
}

const MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'ابان', 'اذر', 'دی', 'بهمن', 'اسفند'];
const pad = (part: string | number) => String(part).padStart(2, '0');

/** the ISO day of a year, month and day of either calendar, or null when the calendar has no such day */
function realDay(year: string | number, month: string | number, day: string | number): string | null {
  const y = Number(year);
  if (!(y >= 1380 && y <= 1450) && !(y >= 2000 && y <= 2100)) return null;
  const text = `${y}/${pad(month)}/${pad(day)}`;
  const iso = normalizeDateToIso(text);
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  const back = y < 1900 ? isoToJalaliDate(iso) : new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10).replace(/-/g, '/');
  return back === text ? iso : null;
}

/** «05/06/15» is a Jalali day without its century, the year first unless only the other way is not in the future */
function shortDay(a: string, b: string, c: string): string | null {
  const century = (part: string) => (Number(part) >= 80 ? 1300 : 1400) + Number(part);
  const latest = Date.now() + 366 * 86_400_000;
  const days = [realDay(century(a), b, c), realDay(century(c), b, a)].filter((d): d is string => d !== null);
  return days.find(d => Date.parse(d) <= latest) ?? days[0] ?? null;
}

/**
 * The day of a cell: a Jalali or Gregorian text (the year or the day first, with an hour before or after it, the month as a
 * word), digits without separators (`14050615`, `050615`, with an hour after them) or the day number of Excel. A cell that
 * Excel itself holds as a date comes here as its ISO day (`readStatementFile`).
 */
export function statementDay(value: unknown): string | null {
  const text = plainText(value).replace(/آ/g, 'ا');
  const yearFirst = /(?<!\d)(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?!\d)/.exec(text);
  if (yearFirst) return realDay(yearFirst[1], yearFirst[2], yearFirst[3]);
  const dayFirst = /(?<!\d)(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})(?!\d)/.exec(text);
  if (dayFirst) return realDay(dayFirst[3], dayFirst[2], dayFirst[1]);
  const short = /(?<!\d)(\d{2})[/\-.](\d{1,2})[/\-.](\d{1,2})(?!\d)/.exec(text);
  if (short) return shortDay(short[1], short[2], short[3]);
  const named = /(\d{1,2})\s*(\p{L}+?)\s*(?:ماه\s*)?(\d{4})/u.exec(text);
  if (named && MONTHS.includes(named[2])) return realDay(named[3], MONTHS.indexOf(named[2]) + 1, named[1]);
  const digits = /(?<!\d)(\d{4})(\d{2})(\d{2})(?:\d{4}|\d{6})?(?!\d)/.exec(text);
  if (digits) return realDay(digits[1], digits[2], digits[3]);
  const number = /^(\d{5,6})(\.\d+)?$/.exec(text);
  if (!number) return null;
  const six = number[1].padStart(6, '0');
  const jalali = number[2] ? null : realDay(1400 + Number(six.slice(0, 2)), six.slice(2, 4), six.slice(4, 6));
  if (jalali) return jalali;
  const serial = new Date((Number(number[1]) - 25_569) * 86_400_000).toISOString().slice(0, 10);
  return serial >= '2000-01-01' && serial <= '2060-01-01' ? serial : null;
}

/** a search text that is a number finds an amount as it is stored and as it is shown («۱٬۰۰۰٬۰۰۰», in rials or in tomans) */
export function amountMatches(search: string, amount: number | string, shown: string): boolean {
  const wanted = plainText(search).replace(/,/g, '');
  return /^\d+(\.\d+)?$/.test(wanted) && [String(amount), plainText(shown).replace(/[^\d.]/g, '')].some(text => text.includes(wanted));
}
