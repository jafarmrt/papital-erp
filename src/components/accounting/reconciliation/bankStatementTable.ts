import {
  DEPOSIT_WORDS, RIAL, TOMAN, WITHDRAWAL_WORDS, clearSideOf, dayReader, digitsOf, isBlank, namesSideAlone, numberOf, plainText, sideOf, someWord, statementDay, wordsOf,
} from './bankStatementCells';
import { settleSideColumn } from './bankStatementEntries';

/**
 * v12 (full review fixes, package 7): reading the Excel file of a bank statement. Every bank writes its own table, so
 * nothing is guessed in silence: the header row is searched below the title rows, a column is recognised by the whole words
 * of its header and by what its cells hold, the window shows the chosen columns and lets the user change them, and every
 * filled row that is left aside is counted with its reason.
 */

export const STATEMENT_COLUMNS = ['date', 'deposit', 'withdrawal', 'amount', 'direction', 'tracking', 'cheque', 'description', 'balance', 'balanceSide'] as const;
export type StatementColumn = (typeof STATEMENT_COLUMNS)[number];
/** the index of the sheet's column each kind is read from */
export type StatementColumns = Partial<Record<StatementColumn, number>>;

export const STATEMENT_COLUMN_LABELS: Record<StatementColumn, string> = {
  date: 'تاریخ', deposit: 'مبلغ واریز', withdrawal: 'مبلغ برداشت', amount: 'مبلغ (یک ستون)', direction: 'نوع (واریز یا برداشت)',
  tracking: 'شماره پیگیری', cheque: 'شماره چک', description: 'شرح', balance: 'مانده', balanceSide: 'طرف مانده (بد یا بس)',
};

export interface StatementSheet {
  name: string;
  /** every line of the sheet from its first one, so a line's place is its number in Excel less one */
  lines: unknown[][];
}

export interface StatementTable {
  /** the place of the sheet in the file, and of the header row in the sheet */
  sheet: number;
  header: number;
  sheetName: string;
  /** false: no row looks like a header, so the user picks it */
  headerFound: boolean;
  headers: string[];
  /** the filled rows under the header, with their line number in the sheet */
  body: { line: number; cells: unknown[] }[];
  columns: StatementColumns;
  /** «بد/بس» may be the side of the balance or of the rows (`settleSideColumn`): the columns of the other reading, when neither is clearly better */
  otherColumns: StatementColumns | null;
  /** the amounts are in tomans, by a header, a title row or the cells themselves */
  inToman: boolean;
  bankName?: string;
}

const HEADER_SEARCH_ROWS = 50;
const SAMPLE_ROWS = 60;

const MONEY_WORDS = new Set(['مبلغ', 'گردش', 'amount', 'ارزش']);
const BALANCE_WORDS = new Set(['مانده', 'موجودی', 'balance']);
/** words that say the column is about a deposit or a withdrawal, not its amount */
const NOT_MONEY = new Set([
  'شناسه', 'شماره', 'کد', 'نام', 'کننده', 'تاریخ', 'زمان', 'ساعت', 'شرح', 'بابت', 'نوع', 'شعبه', 'صاحب', 'پیگیری', 'مرجع', 'کارمزد', 'توضیحات', 'قابل', 'تعداد', 'گیرنده',
  'فرستنده', 'id', 'name', 'date', 'time', 'type', 'no', 'number', 'ref', 'reference', 'code', 'description', 'fee', 'branch', 'count',
]);
/** «واریز به» and «شبای واریز» hold an account, unless the header also says «مبلغ» */
const PLACES = new Set(['به', 'از', 'حساب', 'سپرده', 'شبا', 'شبای', 'کارت', 'مبدا', 'مقصد', 'بانک', 'to', 'from', 'account', 'iban', 'card', 'bank']);

const has = (words: string[], ...all: string[]) => all.every(w => words.includes(w));
const any = (words: string[], ...some: string[]) => some.some(w => words.includes(w));

/** «تشخیص», «ماهیت» or «بدهکار/بستانکار»: the side of the amount or of the balance it stands beside */
const isBareSide = (w: string[]) => any(w, 'تشخیص', 'ماهیت') || (someWord(w, DEPOSIT_WORDS) && someWord(w, WITHDRAWAL_WORDS));
const isAmountHeader = (w: string[]) => !someWord(w, BALANCE_WORDS) && (someWord(w, MONEY_WORDS) || someWord(w, DEPOSIT_WORDS) || someWord(w, WITHDRAWAL_WORDS));
const isBalanceSide = (w: string[], before: string[], after: string[]) => isBareSide(w)
  && (someWord(w, BALANCE_WORDS) || someWord(before, BALANCE_WORDS) || (someWord(after, BALANCE_WORDS) && !isAmountHeader(before)));

/** how well a header names the amount of one side */
function moneyScore(words: string[], own: ReadonlySet<string>, other: ReadonlySet<string>): number {
  if (!someWord(words, own) || someWord(words, other) || someWord(words, NOT_MONEY) || someWord(words, BALANCE_WORDS)) return 0;
  if (someWord(words, MONEY_WORDS)) return 4;
  return someWord(words, PLACES) ? 0 : words.length === 1 ? 3 : 2;
}

/** how well a header names a kind of column; 0 is not at all */
const SCORES: Record<StatementColumn, (words: string[], before: string[], after: string[]) => number> = {
  date: w => {
    if (any(w, 'تاریخ', 'date')) return w.length === 1 ? 4 : any(w, 'سررسید', 'صدور', 'چک', 'due') ? 0 : 3;
    return any(w, 'زمان', 'time', 'روز') ? 1 : 0;
  },
  deposit: w => moneyScore(w, DEPOSIT_WORDS, WITHDRAWAL_WORDS),
  withdrawal: w => moneyScore(w, WITHDRAWAL_WORDS, DEPOSIT_WORDS),
  amount: w => {
    if (someWord(w, NOT_MONEY) || someWord(w, BALANCE_WORDS)) return 0;
    const [deposit, withdrawal] = [someWord(w, DEPOSIT_WORDS), someWord(w, WITHDRAWAL_WORDS)];
    if (someWord(w, MONEY_WORDS)) return deposit !== withdrawal ? 0 : any(w, 'مبلغ', 'amount') ? 4 : 3;
    return deposit && withdrawal ? 1 : 0;
  },
  direction: (w, before, after) => {
    if (someWord(w, BALANCE_WORDS) || isBalanceSide(w, before, after)) return 0;
    return isBareSide(w) ? 3 : any(w, 'نوع', 'type', 'علامت') ? 2 : 0;
  },
  // «شناسه واریز» is the payer's own id and «کد عملیات» a kind of transaction, so neither is a tracking number
  tracking: w => {
    if (any(w, 'تاریخ', 'نام', 'شرح', 'چک', 'مبلغ', 'حساب', 'کارت', 'شعبه', 'ترمینال', 'پایانه', 'دستگاه', 'date', 'name', 'cheque', 'check', 'branch', 'terminal')) return 0;
    if (any(w, 'پیگیری', 'رهگیری', 'tracking', 'trace', 'rrn')) return 6;
    if (any(w, 'مرجع', 'ارجاع', 'reference', 'ref')) return 5;
    if (!any(w, 'تراکنش', 'سند', 'عملیات', 'transaction', 'document')) return 0;
    return any(w, 'شماره', 'no', 'number') ? 4 : any(w, 'شناسه', 'id') ? 3 : 0;
  },
  cheque: w => (any(w, 'چک', 'cheque', 'check') && !any(w, 'تاریخ', 'مبلغ', 'نام', 'بانک', 'سررسید', 'date', 'amount') ? 3 : 0),
  description: w => (any(w, 'شرح', 'description', 'details') ? 4 : any(w, 'توضیحات', 'توضیح', 'جزئیات', 'جزییات', 'memo') ? 3 : has(w, 'بابت') ? 2 : 0),
  // «مانده قبل» is the balance before the row
  balance: w => (someWord(w, BALANCE_WORDS) && !someWord(w, NOT_MONEY) && !isBareSide(w) && !any(w, 'قبل', 'قبلی', 'اولیه', 'ابتدا', 'ابتدای', 'opening', 'previous') ? (w.length === 1 ? 3 : 2) : 0),
  balanceSide: (w, before, after) => (isBalanceSide(w, before, after) ? 3 : 0),
};

type Body = StatementTable['body'];
const filledCells = (body: Body, column: number): unknown[] => body.slice(0, SAMPLE_ROWS).map(r => r.cells[column]).filter(v => !isBlank(v));
/** the numbers of a tracking or cheque column; most rows of a statement have no cheque, so «0» and «-» are no numbers and the first ones may stand far down */
const numberCells = (body: Body, column: number): string[] => body.map(r => digitsOf(r.cells[column])).filter(d => d !== '');
const holdsNumbers = (kind: StatementColumn) => kind === 'tracking' || kind === 'cheque';

/** a column whose cells do not hold what its header promises is not taken */
function cellsFit(filled: unknown[], kind: StatementColumn): boolean {
  if (filled.length === 0) return true;
  const half = (test: (value: unknown) => boolean) => filled.filter(test).length * 2 >= filled.length;
  if (kind === 'date') {
    const read = dayReader(filled);
    return half(v => read(v) !== null);
  }
  if (kind === 'balanceSide') return half(v => sideOf(v) !== null);
  // most rows of «نوع تراکنش» may be a fee or a transfer; the few that name a side are read by it
  if (kind === 'direction') return filled.some(v => sideOf(v) !== null);
  // a number that comes again and again is the code of something, not the number of one transaction
  if (holdsNumbers(kind)) {
    const different = new Set(filled).size;
    return filled.length === 1 || (different > 1 && different * 3 >= filled.length);
  }
  return kind === 'description' || half(v => numberOf(v) !== null);
}

function columnsOf(headers: string[], body: Body): StatementColumns {
  const words = headers.map(wordsOf);
  const cells = headers.map((_, i) => filledCells(body, i));
  const columns: StatementColumns = {};
  const taken = new Set<number>();
  for (const kind of STATEMENT_COLUMNS) {
    let best = 0;
    words.forEach((w, i) => {
      const named = SCORES[kind](w, words[i - 1] ?? [], words[i + 1] ?? []);
      if (named === 0 || taken.has(i)) return;
      const held = holdsNumbers(kind) ? numberCells(body, i) : kind === 'direction' ? body.map(r => r.cells[i]).filter(v => !isBlank(v)) : cells[i];
      if (!cellsFit(held, kind)) return;
      // an empty «تاریخ» does not win over a filled «تاریخ مؤثر»; an empty «واریز» is a statement without deposits
      const score = named + (held.length > 0 && !['deposit', 'withdrawal'].includes(kind) ? 10 : 0)
        + (kind === 'direction' && held.length > 0 ? held.filter(v => sideOf(v) !== null).length / held.length : 0);
      if (score <= best) return;
      best = score;
      columns[kind] = i;
    });
    const chosen = columns[kind];
    if (chosen !== undefined) taken.add(chosen);
  }
  return columns;
}

/** a second column that may name the sides of the rows: «نوع» with «واریز» or «برداشت» on most of them, beside «تشخیص» */
function wordsColumn(headers: string[], body: Body, columns: StatementColumns): number | undefined {
  const taken = new Set(Object.values(columns));
  const found = headers.map(wordsOf).findIndex((w, i, all) => {
    if (taken.has(i) || SCORES.direction(w, all[i - 1] ?? [], all[i + 1] ?? []) === 0) return false;
    const filled = filledCells(body, i);
    return filled.length > 0 && filled.filter(v => clearSideOf(v) !== null && !namesSideAlone(v)).length * 2 >= filled.length;
  });
  return found < 0 ? undefined : found;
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

const textCells = (cells: readonly unknown[]): string[] => Array.from(cells, c => String(c ?? '').trim());

/** the second row of a two-row header («گردش» over «بدهکار» and «بستانکار») under its first row, or null when it is data */
function joinedHeader(first: string[], second: readonly unknown[]): string[] | null {
  const under = textCells(second);
  if (under.every(c => c === '') || under.some(c => c !== '' && (statementDay(c) !== null || /\d/.test(plainText(c))))) return null;
  let parent = '';
  return Array.from({ length: Math.max(first.length, under.length) }, (_, i) => {
    const own = first[i] ?? '';
    if (own) parent = own;
    // a cell merged over several columns is filled only in its first one; «تاریخ» or «شرح» beside a blank cell is not such a cell
    const over = own || (someWord(wordsOf(parent), NOT_MONEY) ? '' : parent);
    return under[i] ? `${over} ${under[i]}`.trim() : own;
  });
}

/** the unit a file says its amounts are in; one that says nothing is in rials, as the banks write */
function saysToman(titles: string[], headers: string[], body: Body, columns: StatementColumns): boolean {
  const says = (texts: unknown[], words: ReadonlySet<string>) => texts.some(t => someWord(wordsOf(t), words));
  const money = [columns.deposit, columns.withdrawal, columns.amount, columns.balance].filter((i): i is number => i !== undefined);
  for (const texts of [money.flatMap(i => filledCells(body, i)), money.map(i => headers[i]), titles]) {
    if (says(texts, RIAL)) return false;
    if (says(texts, TOMAN)) return true;
  }
  return false;
}

function tableAt(sheet: number, { name, lines }: StatementSheet, header: number, joined: boolean): StatementTable | null {
  const first = textCells(lines[header] ?? []);
  const headers = joined ? joinedHeader(first, lines[header + 1] ?? []) : first;
  if (!headers) return null;
  const start = header + (joined ? 2 : 1);
  const body = lines.slice(start).map((cells, i) => ({ line: start + i + 1, cells: Array.from(cells) })).filter(r => r.cells.some(c => !isBlank(c)));
  const found = columnsOf(headers, body);
  const { columns, other } = settleSideColumn(found, body, {
    namesBalance: someWord(wordsOf(headers[found.balanceSide ?? -1]), BALANCE_WORDS), bareDirection: isBareSide(wordsOf(headers[found.direction ?? -1])),
    words: wordsColumn(headers, body, found),
  });
  const titles = lines.slice(0, header).flatMap(textCells);
  return {
    sheet, header, sheetName: name, headers, body, columns, otherColumns: other, headerFound: columns.date !== undefined && readsMoney(columns),
    inToman: saysToman(titles, headers, body, columns), bankName: bankNameOf(name, titles),
  };
}

/** the table of a sheet whose header the user picked: one row, or two when the second one says more */
export function statementTableAt(sheets: StatementSheet[], sheet: number, header: number): StatementTable {
  const [one, two] = [tableAt(sheet, sheets[sheet], header, false), tableAt(sheet, sheets[sheet], header, true)];
  const kinds = (t: StatementTable | null) => (t ? Object.keys(t.columns).length : 0);
  return (kinds(two) > kinds(one) ? two : one) as StatementTable;
}

/** the table of a sheet, its header looked for in the first lines; without one the fullest of them stands in for it */
export function findStatementTable(sheets: StatementSheet[], sheet: number): StatementTable {
  const { lines } = sheets[sheet];
  let best: StatementTable | null = null;
  const places = lines.slice(0, HEADER_SEARCH_ROWS).map((_, i) => i).filter(i => textCells(lines[i]).filter(c => c !== '').length > 1);
  for (const header of places) {
    const table = statementTableAt(sheets, sheet, header);
    if (table.headerFound && (!best || Object.keys(table.columns).length > Object.keys(best.columns).length)) best = table;
  }
  if (best) return best;
  const width = (i: number) => textCells(lines[i]).filter(c => c !== '').length;
  return statementTableAt(sheets, sheet, places.length > 0 ? places.reduce((a, b) => (width(b) > width(a) ? b : a)) : 0);
}

const EXCEL_FILE = [[0x50, 0x4b], [0xd0, 0xcf]];

/** the text of a CSV or HTML file, in the encoding it is written in (Windows-1256 is what older bank systems write) */
function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1256').decode(bytes);
  }
}

/** the filled sheets of a bank's file */
export async function readStatementFile(buffer: ArrayBuffer): Promise<StatementSheet[]> {
  const xlsx = await import('xlsx');
  const bytes = new Uint8Array(buffer);
  // `raw` keeps the texts of a CSV file as written (a long tracking number, a day)
  const book = EXCEL_FILE.some(([a, b]) => bytes[0] === a && bytes[1] === b)
    ? xlsx.read(bytes, { type: 'array', cellNF: true }) : xlsx.read(decodeText(bytes), { type: 'string', raw: true });
  const date1904 = Boolean(book.Workbook?.WBProps?.date1904);
  const sheets = book.SheetNames.map(name => {
    const sheet = book.Sheets[name];
    for (const [address, cell] of Object.entries(sheet) as [string, { t?: string; z?: string | number; v?: unknown; w?: string }][]) {
      if (address.startsWith('!') || cell.t !== 'n' || !cell.z || !xlsx.SSF.is_date(String(cell.z))) continue;
      const day = xlsx.SSF.parse_date_code(Number(cell.v), { date1904 }) as { y: number; m: number; d: number } | null;
      if (day && day.y >= 2000) Object.assign(cell, { t: 's', z: undefined, w: undefined, v: `${day.y}-${String(day.m).padStart(2, '0')}-${String(day.d).padStart(2, '0')}` });
    }
    return { name, lines: xlsx.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: true, range: 0 }) };
  }).filter(s => s.lines.some(l => l.some(c => !isBlank(c))));
  if (sheets.length === 0) throw new Error('این فایل خالی است.');
  return sheets;
}

/** the first sheet that holds a statement's table, or the first sheet for the user to pick the header row in */
export function firstStatementTable(sheets: StatementSheet[]): StatementTable {
  const tables = sheets.map((_, i) => findStatementTable(sheets, i));
  return tables.find(t => t.headerFound) ?? tables[0];
}
