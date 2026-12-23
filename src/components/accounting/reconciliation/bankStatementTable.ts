import { hasMisplacedGroupSeparator } from '../../../lib/numericInput';
import { isoToJalaliDate, toEnglishDigits } from '../../../utils';
import { normalizeDateToIso, parseCleanAmount, type StatementRow } from './bankStatementMatcher';

/**
 * v12 (full review fixes, package 7): reading the Excel file of a bank statement. Every bank writes its own table, so
 * nothing is guessed in silence: the header row is searched below the title rows, a column is recognised by the whole words
 * of its header and by what its cells hold, the window shows the chosen columns and lets the user change them, and every
 * filled row that is left aside is counted with its reason.
 */

export const STATEMENT_COLUMNS = ['date', 'deposit', 'withdrawal', 'amount', 'direction', 'tracking', 'cheque', 'description', 'balance'] as const;
export type StatementColumn = (typeof STATEMENT_COLUMNS)[number];
/** the index of the sheet's column each kind is read from */
export type StatementColumns = Partial<Record<StatementColumn, number>>;

export const STATEMENT_COLUMN_LABELS: Record<StatementColumn, string> = {
  date: 'تاریخ', deposit: 'مبلغ واریز', withdrawal: 'مبلغ برداشت', amount: 'مبلغ (یک ستون)', direction: 'نوع (واریز یا برداشت)',
  tracking: 'شماره پیگیری', cheque: 'شماره چک', description: 'شرح', balance: 'مانده',
};

export interface StatementTable {
  sheetName: string;
  headers: string[];
  /** the filled rows under the header, with their line number in the sheet */
  body: { line: number; cells: unknown[] }[];
  columns: StatementColumns;
  bankName?: string;
}

export type SkipReason = 'no_date' | 'no_amount' | 'bad_amount' | 'both_sides' | 'no_direction';

export const SKIP_REASON_LABELS: Record<SkipReason, string> = {
  no_date: 'تاریخ ندارد یا تاریخش خوانده نشد',
  no_amount: 'مبلغ ندارد',
  bad_amount: 'مبلغش خوانده نشد',
  both_sides: 'هم واریز دارد و هم برداشت',
  no_direction: 'معلوم نیست واریز است یا برداشت',
};

export interface SkippedRow { line: number; reason: SkipReason; text: string }

export interface StatementReading {
  rows: StatementRow[];
  skipped: SkippedRow[];
  /** a file with one amount column that never says which side a row is on: every row was read as a deposit */
  sideUnknown: boolean;
}

const HEADER_SEARCH_ROWS = 50;
const SAMPLE_ROWS = 60;

/** the words of a header or a cell, with one spelling of «ی» and «ک» and without punctuation, ZWNJ or vowel marks */
export const wordsOf = (value: unknown): string[] => toEnglishDigits(String(value ?? '')).toLowerCase()
  .replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u064b-\u0652]/g, '')
  .split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const DEPOSIT = new Set(['واریز', 'واریزی', 'بستانکار', 'بستانکاری', 'بس', 'ورودی', 'ورود', 'credit', 'deposit', 'deposits', 'credits', 'cr']);
const WITHDRAWAL = new Set(['برداشت', 'برداشتی', 'بدهکار', 'بدهکاری', 'بد', 'خروجی', 'خروج', 'debit', 'withdrawal', 'withdrawals', 'debits', 'dr']);
const AMOUNT = new Set(['مبلغ', 'amount', 'ارزش']);
const BALANCE = new Set(['مانده', 'موجودی', 'balance']);
/** words that say the column is about the deposit or the withdrawal, not its amount */
const NOT_MONEY = new Set([
  'شناسه', 'شماره', 'کد', 'نام', 'کننده', 'تاریخ', 'زمان', 'ساعت', 'شرح', 'بابت', 'نوع', 'شعبه', 'صاحب', 'پیگیری', 'مرجع', 'کارمزد', 'توضیحات',
  'id', 'name', 'date', 'time', 'type', 'no', 'number', 'ref', 'reference', 'code', 'description', 'fee', 'branch',
]);

const some = (words: string[], set: Set<string>) => words.some(w => set.has(w));
const has = (words: string[], ...all: string[]) => all.every(w => words.includes(w));

/** how well a header names a kind of column; 0 is not at all */
const SCORES: Record<StatementColumn, (words: string[]) => number> = {
  date: w => (has(w, 'تاریخ') || has(w, 'date') ? (w.length === 1 ? 4 : some(w, new Set(['سررسید', 'صدور', 'چک', 'due'])) ? 0 : 3) : w.length === 1 && (w[0] === 'زمان' || w[0] === 'time') ? 1 : 0),
  deposit: w => (some(w, DEPOSIT) && !some(w, WITHDRAWAL) && !some(w, NOT_MONEY) && !some(w, BALANCE) ? (w.length === 1 ? 3 : 2) : 0),
  withdrawal: w => (some(w, WITHDRAWAL) && !some(w, DEPOSIT) && !some(w, NOT_MONEY) && !some(w, BALANCE) ? (w.length === 1 ? 3 : 2) : 0),
  amount: w => (some(w, NOT_MONEY) || some(w, BALANCE) ? 0
    : some(w, AMOUNT) && !some(w, DEPOSIT) && !some(w, WITHDRAWAL) ? (w.length === 1 ? 4 : 3) : some(w, DEPOSIT) && some(w, WITHDRAWAL) ? 1 : 0),
  direction: w => (some(w, DEPOSIT) && some(w, WITHDRAWAL) ? 3 : has(w, 'نوع') || has(w, 'type') || has(w, 'ماهیت') ? 2 : 0),
  tracking: w => {
    if (some(w, new Set(['تاریخ', 'نام', 'شرح', 'چک', 'مبلغ', 'date', 'name', 'cheque', 'check']))) return 0;
    if (some(w, new Set(['پیگیری', 'رهگیری', 'tracking', 'trace', 'rrn']))) return 5;
    if (some(w, new Set(['مرجع', 'ارجاع', 'reference', 'ref']))) return 4;
    if (some(w, new Set(['شماره', 'شناسه', 'کد', 'id', 'no', 'number'])) && some(w, new Set(['تراکنش', 'سند', 'عملیات', 'transaction', 'document']))) return 3;
    return has(w, 'شناسه') && some(w, new Set(['واریز', 'پرداخت'])) ? 2 : 0;
  },
  cheque: w => (some(w, new Set(['چک', 'cheque', 'check'])) && !some(w, new Set(['تاریخ', 'مبلغ', 'نام', 'بانک', 'سررسید', 'date', 'amount'])) ? 3 : 0),
  description: w => (some(w, new Set(['شرح', 'description', 'details'])) ? 4 : some(w, new Set(['توضیحات', 'توضیح', 'جزئیات', 'جزییات', 'memo'])) ? 3 : has(w, 'بابت') ? 2 : 0),
  balance: w => (some(w, BALANCE) && !some(w, NOT_MONEY) ? (w.length === 1 ? 3 : 2) : 0),
};

const isBlank = (value: unknown) => value === null || value === undefined || String(value).trim() === '';

/** the ISO day of a year, month and day of either calendar, or null when the calendar has no such day */
function realDay(year: string, month: string, day: string): string | null {
  const [m, d] = [month.padStart(2, '0'), day.padStart(2, '0')];
  const iso = normalizeDateToIso(`${year}/${m}/${d}`);
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  const back = Number(year) < 1900 ? isoToJalaliDate(iso) : new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10).replace(/-/g, '/');
  return back === `${year}/${m}/${d}` ? iso : null;
}

/** the day of a cell: an Excel day number, a Gregorian or Jalali text (with an hour, or the day first), or eight digits */
export function statementDay(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (typeof value === 'number' && value > 20_000 && value < 80_000) return new Date(Math.floor(value - 25_569) * 86_400_000).toISOString().slice(0, 10);
  const text = toEnglishDigits(String(value ?? '')).trim();
  const whole = /(?<!\d)(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?!\d)/.exec(text);
  if (whole) return realDay(whole[1], whole[2], whole[3]);
  const dayFirst = /(?<!\d)(\d{1,2})[/\-.](\d{1,2})[/\-.](1[34]\d{2})(?!\d)/.exec(text);
  if (dayFirst) return realDay(dayFirst[3], dayFirst[2], dayFirst[1]);
  const digits = /(?<!\d)(\d{4})(\d{2})(\d{2})(?!\d)/.exec(text);
  return digits ? realDay(digits[1], digits[2], digits[3]) : null;
}

/** null: the cell is filled but holds no number */
function amountOf(value: unknown): number | null {
  if (isBlank(value) || /^[-–—\s]*$/.test(String(value))) return 0;
  if (typeof value === 'number') return Math.abs(value);
  const text = toEnglishDigits(String(value));
  if (!/\d/.test(text) || /\d[/:]\d/.test(text) || hasMisplacedGroupSeparator(text.replace(/[^\d,٬.-]/g, ''))) return null;
  const amount = parseCleanAmount(value);
  return amount === 0 && /[1-9]/.test(text) ? null : amount;
}

const isNegative = (value: unknown) => (typeof value === 'number' ? value < 0 : /^\s*\(.*\)\s*$|-\s*\d|\d\s*-\s*$/.test(toEnglishDigits(String(value ?? '')).replace(/−/g, '-')));

function sideOf(value: unknown): 'receipt' | 'payment' | null {
  const words = wordsOf(value);
  const [deposit, withdrawal] = [some(words, DEPOSIT), some(words, WITHDRAWAL)];
  return deposit === withdrawal ? null : deposit ? 'receipt' : 'payment';
}

/** the share of the filled cells of a column that pass a test, or null for an empty column */
function share(body: StatementTable['body'], column: number, test: (value: unknown) => boolean): number | null {
  const filled = body.slice(0, SAMPLE_ROWS).map(r => r.cells[column]).filter(v => !isBlank(v));
  return filled.length === 0 ? null : filled.filter(test).length / filled.length;
}

/** a column whose cells do not hold what its header promises is not taken */
function cellsFit(body: StatementTable['body'], column: number, kind: StatementColumn): boolean {
  const part = kind === 'date' ? share(body, column, v => statementDay(v) !== null)
    : kind === 'deposit' || kind === 'withdrawal' || kind === 'amount' || kind === 'balance' ? share(body, column, v => amountOf(v) !== null)
      : kind === 'direction' ? share(body, column, v => sideOf(v) !== null) : 1;
  return part === null || part >= 0.5;
}

function columnsOf(headers: string[], body: StatementTable['body'] | null): StatementColumns {
  const words = headers.map(wordsOf);
  const columns: StatementColumns = {};
  const taken = new Set<number>();
  for (const kind of STATEMENT_COLUMNS) {
    let best = 0;
    words.forEach((w, i) => {
      const score = SCORES[kind](w);
      if (score <= best || taken.has(i) || (body && !cellsFit(body, i, kind))) return;
      best = score;
      columns[kind] = i;
    });
    const chosen = columns[kind];
    if (chosen !== undefined) taken.add(chosen);
  }
  return columns;
}

export const readsMoney = (c: StatementColumns) => c.deposit !== undefined || c.withdrawal !== undefined || c.amount !== undefined;

const BANKS: [string, string, string][] = [
  ['ملت', 'mellat', 'بانک ملت'], ['ملی', 'melli', 'بانک ملی'], ['سامان', 'saman', 'بانک سامان'], ['پاسارگاد', 'pasargad', 'بانک پاسارگاد'],
  ['تجارت', 'tejarat', 'بانک تجارت'], ['صادرات', 'saderat', 'بانک صادرات'], ['رسالت', 'resalat', 'بانک قرض‌الحسنه رسالت'],
];

/** the bank a title row or the sheet's name says («بانک ملت»); a bare «ملی» of a title row may be «کد ملی» and is not read */
function bankNameOf(sheetName: string, titles: string[]): string | undefined {
  const sheet = wordsOf(sheetName);
  const texts = titles.map(t => ` ${wordsOf(t).join(' ')} `);
  const found = BANKS.filter(([fa, en]) => sheet.includes(fa) || sheet.includes(en)
    || texts.some(t => t.includes(` بانک ${fa} `) || t.includes(` بانک قرض الحسنه ${fa} `) || t.includes(` ${en} `)));
  return found.length === 1 ? found[0][2] : undefined;
}

/** the table of one sheet, or null when no row of its first lines looks like a header */
export function statementTableOf(sheetName: string, lines: readonly (readonly unknown[])[]): StatementTable | null {
  let header = -1;
  let best = 0;
  lines.slice(0, HEADER_SEARCH_ROWS).forEach((cells, i) => {
    const found = columnsOf(Array.from(cells, c => String(c ?? '')), null);
    const count = Object.keys(found).length;
    if (found.date !== undefined && readsMoney(found) && count > best) { best = count; header = i; }
  });
  if (header < 0) return null;
  const headers = Array.from(lines[header], c => String(c ?? '').trim());
  const body = lines.slice(header + 1).map((cells, i) => ({ line: header + i + 2, cells: Array.from(cells) })).filter(r => r.cells.some(c => !isBlank(c)));
  return { sheetName, headers, body, columns: columnsOf(headers, body), bankName: bankNameOf(sheetName, lines.slice(0, header).flatMap(l => Array.from(l, c => String(c ?? '')))) };
}

/** the first sheet of the file that holds a statement's table */
export async function readStatementTable(buffer: ArrayBuffer): Promise<StatementTable> {
  const xlsx = await import('xlsx');
  // `raw` keeps the texts of a CSV file as written (a long tracking number, a day), `codepage` reads its Persian
  const book = xlsx.read(buffer, { type: 'array', raw: true, codepage: 65001 });
  const sheets = book.SheetNames.map(name => ({ name, lines: xlsx.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1, defval: '', blankrows: true }) }));
  if (sheets.every(s => s.lines.every(l => l.every(isBlank)))) throw new Error('این فایل خالی است.');
  for (const sheet of sheets) {
    const table = statementTableOf(sheet.name, sheet.lines);
    if (table) return table;
  }
  throw new Error('سطر عنوان ستون‌ها در این فایل پیدا نشد. جدول باید ستون «تاریخ» و ستون «واریز» و «برداشت» (یا «مبلغ») داشته باشد.');
}

/** the rows of the statement by the chosen columns; every filled row is either in `rows` or in `skipped` */
export function readStatementRows(table: StatementTable, columns: StatementColumns = table.columns): StatementReading {
  const rows: StatementRow[] = [];
  const skipped: SkippedRow[] = [];
  const cell = (cells: unknown[], kind: StatementColumn): unknown => { const i = columns[kind]; return i === undefined ? '' : cells[i]; };
  const anyNegative = table.body.some(r => isNegative(cell(r.cells, 'amount')));
  const twoColumns = columns.deposit !== undefined || columns.withdrawal !== undefined;
  let bySideless = 0;

  for (const { line, cells } of table.body) {
    const leave = (reason: SkipReason) => skipped.push({ line, reason, text: cells.filter(c => !isBlank(c)).map(c => String(c).trim()).join(' · ').slice(0, 160) });
    const [deposit, withdrawal, single] = [amountOf(cell(cells, 'deposit')), amountOf(cell(cells, 'withdrawal')), amountOf(cell(cells, 'amount'))];
    if (deposit === null || withdrawal === null || (single === null && !deposit && !withdrawal)) { leave('bad_amount'); continue; }
    if (deposit > 0 && withdrawal > 0) { leave('both_sides'); continue; }
    let amount = deposit || withdrawal;
    let type: StatementRow['type'] | null = deposit > 0 ? 'receipt' : 'payment';
    if (amount === 0 && single) {
      amount = single;
      const said = sideOf(cell(cells, 'direction'));
      type = isNegative(cell(cells, 'amount')) ? 'payment' : said ?? (columns.direction !== undefined ? null : 'receipt');
      if (columns.direction === undefined && !anyNegative) bySideless += 1;
    }
    if (amount === 0) { leave('no_amount'); continue; }
    const day = statementDay(cell(cells, 'date'));
    if (!day) { leave('no_date'); continue; }
    if (type === null) { leave('no_direction'); continue; }
    const balance = cell(cells, 'balance');
    const balanceValue = amountOf(balance);
    rows.push({
      rowNo: rows.length + 1, line, date: day, amount, type,
      description: String(cell(cells, 'description') ?? '').trim(),
      tracking: digitsOf(cell(cells, 'tracking')),
      chequeNumber: digitsOf(cell(cells, 'cheque')),
      balance: isBlank(balance) || balanceValue === null ? undefined : isNegative(balance) ? -balanceValue : balanceValue,
    });
  }
  return { rows, skipped, sideUnknown: !twoColumns && bySideless > 0 };
}

const digitsOf = (value: unknown) => toEnglishDigits(String(value ?? '')).replace(/\D/g, '');
