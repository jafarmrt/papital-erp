import { describe, expect, it } from 'vitest';
import * as xlsx from 'xlsx';
import { balanceOf, dayReader, numberOf, statementDay } from '../../components/accounting/reconciliation/bankStatementCells';
import {
  findStatementTable, firstStatementTable, readStatementFile, statementTableAt, type StatementTable,
} from '../../components/accounting/reconciliation/bankStatementTable';
import { readStatementRows } from '../../components/accounting/reconciliation/bankStatementRows';

/** v12 (full review fixes, package 7): the table of a bank's file is found, read by its own headers, and nothing is dropped in silence */

const fileOf = (lines: unknown[][], sheet = 'Sheet1'): ArrayBuffer => {
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(lines), sheet);
  return xlsx.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
};
const tableOf = (lines: unknown[][]): StatementTable => {
  const table = findStatementTable([{ name: 'Sheet1', lines }], 0);
  if (!table.headerFound) throw new Error('no header row was found');
  return table;
};
const readStatementTable = async (file: ArrayBuffer): Promise<StatementTable> => firstStatementTable(await readStatementFile(file));
const short = (table: StatementTable, columns = table.columns) => readStatementRows(table, columns).rows.map(r => [r.date, r.type, r.amount]);

describe('the table of a bank statement', () => {
  it('finds the header row under the title rows of the bank', async () => {
    const table = await readStatementTable(fileOf([
      ['صورت‌حساب بانک ملت', '', '', ''], ['شماره حساب', '123456', 'از تاریخ', '1405/06/01'], [],
      ['ردیف', 'تاریخ', 'شرح', 'برداشت', 'واریز', 'مانده', 'شماره پیگیری'],
      [1, '1405/06/15', 'واریز پایا', '', '1,500,000', '3,500,000', '00778899'],
      [2, '1405/06/16', 'خرید', '۲۵۰٬۰۰۰', '', '3,250,000', '778900'],
    ]));
    expect(table.bankName).toBe('بانک ملت');
    const { rows, skipped } = readStatementRows(table);
    expect(skipped).toEqual([]);
    expect(rows).toMatchObject([
      { rowNo: 1, line: 5, date: '2026-09-06', type: 'receipt', amount: 1_500_000, tracking: '00778899', balance: 3_500_000, description: 'واریز پایا' },
      { rowNo: 2, line: 6, date: '2026-09-07', type: 'payment', amount: 250_000, tracking: '778900', balance: 3_250_000 },
    ]);
  });

  it('never takes the deposit id, the payer name or a fee for the amount', () => {
    const table = tableOf([
      ['تاریخ واریز', 'شناسه واریز', 'نام واریز کننده', 'کارمزد برداشت', 'واریز', 'برداشت'],
      ['1405/06/15', '7788', 'علی رضایی', '100', '1500000', ''],
      ['1405/06/15', '', 'مینا', '', '', '900000'],
    ]);
    expect(table.columns).toEqual({ date: 0, deposit: 4, withdrawal: 5 });
    expect(short(table)).toEqual([['2026-09-06', 'receipt', 1_500_000], ['2026-09-06', 'payment', 900_000]]);
  });

  it('reads debtor and creditor columns, English headers and Arabic letters', () => {
    expect(short(tableOf([['تاريخ', 'بدهكار', 'بستانكار', 'مانده'], ['1405/06/15', '0', '500000', '1']]))).toEqual([['2026-09-06', 'receipt', 500_000]]);
    expect(short(tableOf([['Transaction Date', 'Debit', 'Credit', 'Balance'], ['2026-09-06', '700', '', '1']]))).toEqual([['2026-09-06', 'payment', 700]]);
  });

  it('reads one amount column by its sign or by the column that says deposit or withdrawal', () => {
    expect(short(tableOf([['تاریخ', 'مبلغ'], ['1405/06/15', '500000'], ['1405/06/15', '-200000'], ['1405/06/15', '(300000)']])))
      .toEqual([['2026-09-06', 'receipt', 500_000], ['2026-09-06', 'payment', 200_000], ['2026-09-06', 'payment', 300_000]]);
    const said = tableOf([['تاریخ', 'مبلغ', 'نوع تراکنش'], ['1405/06/15', '500000', 'واریز'], ['1405/06/15', '200000', 'برداشت'], ['1405/06/15', '9000', 'سایر']]);
    expect(short(said)).toEqual([['2026-09-06', 'receipt', 500_000], ['2026-09-06', 'payment', 200_000]]);
    expect(readStatementRows(said).skipped).toMatchObject([{ line: 4, reason: 'no_direction' }]);
    expect(readStatementRows(said).sideUnknown).toBe(false);
  });

  it('says so when nothing tells a deposit from a withdrawal', () => {
    expect(readStatementRows(tableOf([['تاریخ', 'مبلغ'], ['1405/06/15', '500000']])).sideUnknown).toBe(true);
  });

  it('counts every filled row it leaves aside, with the reason', () => {
    const reading = readStatementRows(tableOf([
      ['تاریخ', 'واریز', 'برداشت', 'شرح'],
      ['1405/06/15', '100', '', 'خوب'],
      ['1405/06/15', '', '', 'مانده از قبل'],
      ['', '100', '', 'بی تاریخ'],
      ['1405/06/15', '100', '50', 'دو طرفه'],
      ['1405/06/15', 'نامعلوم', '', 'بی عدد'],
      ['1405/06/15', '12,5', '', 'جداکننده غلط'],
      ['', '', '', ''],
    ]));
    expect(reading.rows).toHaveLength(1);
    expect(reading.skipped.map(s => [s.line, s.reason])).toEqual([[3, 'no_amount'], [4, 'no_date'], [5, 'both_sides'], [6, 'bad_amount'], [7, 'bad_amount']]);
  });

  it('reads the rows again by the columns the user picks', () => {
    const table = tableOf([['تاریخ', 'مبلغ', 'عملیات', 'کد'], ['1405/06/15', '500000', 'برداشت', '99887']]);
    expect(short(table)).toEqual([['2026-09-06', 'receipt', 500_000]]);
    const picked = { ...table.columns, direction: 2, tracking: 3 };
    expect(readStatementRows(table, picked).rows).toMatchObject([{ type: 'payment', tracking: '99887' }]);
  });

  it('keeps the sign of the balance', () => {
    expect(readStatementRows(tableOf([['تاریخ', 'واریز', 'برداشت', 'مانده'], ['1405/06/15', '', '100', '-300']])).rows[0].balance).toBe(-300);
  });

  it('reads a CSV file with Persian headers and long numbers as they are written', async () => {
    const csv = new TextEncoder().encode('تاریخ,واریز,برداشت,شماره پیگیری\n1405/06/15,2500000,,140506151234567890\n');
    const { rows } = readStatementRows(await readStatementTable(csv.buffer));
    expect(rows).toMatchObject([{ date: '2026-09-06', amount: 2_500_000, type: 'receipt', tracking: '140506151234567890' }]);
  });

  it('looks for the table on the next sheet, and leaves the choice to the user when there is none', async () => {
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['راهنما'], ['این برگه جدول ندارد']]), 'راهنما');
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['تاریخ', 'واریز'], ['1405/06/15', 10]]), 'گردش');
    expect((await readStatementTable(xlsx.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)).sheetName).toBe('گردش');
    const unknown = await readStatementFile(fileOf([['گزارش'], ['روز ثبت', 'آمد'], ['1405/06/15', 10]]));
    expect(firstStatementTable(unknown)).toMatchObject({ headerFound: false, header: 1 });
    expect(readStatementRows(statementTableAt(unknown, 0, 1), { date: 0, deposit: 1 }).rows).toMatchObject([{ date: '2026-09-06', amount: 10, line: 3 }]);
    await expect(readStatementTable(fileOf([[]]))).rejects.toThrow('خالی');
  });

  it('reads the day in every way a bank writes it', () => {
    const days = [
      '1405/06/15', '1405-6-15', '14050615', '۱۴۰۵/۰۶/۱۵ ۱۴:۳۰', '14:30 1405/06/15', '15/06/1405', '2026-09-06T08:00:00Z', '2026/09/06', '06/09/2026', 46271, 46271.6,
      '05/06/15', '050615', 50615, '14050615143000', '140506151430', '15 شهریور 1405', '۱۵ شهریورماه ۱۴۰۵', '\u200e1405/06/15',
    ];
    for (const day of days) expect(statementDay(day), String(day)).toBe('2026-09-06');
    for (const day of ['', 'جمع', '1405/13/40', 12, null, 1500000, 99999, '1405/06', '15 چیزی 1405', '24/08/26', '260824', 'جمع از 1405/06/01 تا 1405/06/31', '1405/06/01 - 1405/06/31']) expect(statementDay(day), String(day)).toBeNull();
  });

  it('reads an amount in every way a bank writes it, and leaves one with two readings unread', () => {
    const amounts: [unknown, number | null][] = [
      ['۱۲۵۰٫۵۰', 1250.5], ['۱٬۲۵۰٬۰۰۰٫۰۰', 1_250_000], ['1500000-', -1_500_000], ['1,500,000-', -1_500_000], ['\u200e-1500000', -1_500_000], ['−1500000', -1_500_000],
      ['(1,500,000)', -1_500_000], ['1.500.000', 1_500_000], ['۱٬۵۰۰٬۰۰۰ ریال', 1_500_000], ['۱،۵۰۰،۰۰۰', 1_500_000], [1500000, 1_500_000], [-2.5, -2.5], ['0.500', 0.5],
      ['', 0], ['-', 0], ['۱۲،۵', null], ['12,5', null], ['1.500', null], ['12 تا 15', null], ['1.5E+09', null], ['نامعلوم', null],
    ];
    for (const [text, amount] of amounts) expect(numberOf(text), String(text)).toBe(amount);
    expect([balanceOf('5000 بد'), balanceOf('5000 بس'), balanceOf('-300'), balanceOf(''), balanceOf('؟')]).toEqual([-5000, 5000, -300, undefined, undefined]);
  });

  it('takes no account, card or available balance for an amount', () => {
    const table = tableOf([
      ['تاریخ', 'واریز به', 'برداشت از', 'شبای واریز', 'حساب بستانکار', 'قابل برداشت', 'مبلغ واریز', 'مبلغ برداشت'],
      ['1405/06/15', '603799', '1', '120', '77', '900', '1500000', ''], ['1405/06/16', '603799', '1', '120', '77', '800', '', '100'],
    ]);
    expect(table.columns).toEqual({ date: 0, deposit: 6, withdrawal: 7 });
  });

  it('takes the number of a transaction for its tracking number, not the code of its kind', () => {
    const rows = [['1405/06/15', '10', '4401', '88001'], ['1405/06/16', '20', '4401', '88002']];
    expect(tableOf([['تاریخ', 'واریز', 'کد عملیات', 'شماره سند'], ...rows]).columns.tracking).toBe(3);
    expect(tableOf([['تاریخ', 'واریز', 'کد تراکنش', 'سایر'], ...rows]).columns.tracking).toBeUndefined();
    const kinds = [['1405/06/15', '10', '1010', '6512'], ['1405/06/16', '20', '2020', '6513'], ['1405/06/16', '30', '1010', '6512']];
    expect(tableOf([['تاریخ', 'واریز', 'کد عملیات', 'کد شعبه تراکنش'], ...kinds]).columns.tracking).toBeUndefined();
  });

  /** the side and amount of every row read, then the line and reason of every row left aside */
  const told = (lines: unknown[][]) => {
    const { rows, skipped } = readStatementRows(tableOf(lines));
    return [rows.map(r => (r.type === 'receipt' ? r.amount : -r.amount)), skipped.map(s => [s.line, s.reason])];
  };
  const onDays = (rows: string[][]) => rows.map((r, i) => [`1405/06/${15 + i}`, ...r]);

  it('reads the headers banks write in two rows or in other words', () => {
    const both: [string, unknown[][]][] = [
      ['a merged turnover over debtor and creditor', [['ردیف', 'تاریخ', 'گردش', '', 'مانده'], ['', '', 'بدهکار', 'بستانکار', ''], [1, '1405/06/15', '', '500', '900'], [2, '1405/06/15', '100', '', '800']]],
      ['a merged amount over deposit and withdrawal', [['تاریخ', 'مبلغ', '', 'شرح'], ['', 'برداشت', 'واریز', ''], ['1405/06/15', '', '500', 'الف'], ['1405/06/15', '100', '', 'ب']]],
      ['names in the second row only', [['ردیف', 'تاریخ', '', ''], ['', '', 'بدهکار', 'بستانکار'], [1, '1405/06/15', '', '500'], [2, '1405/06/15', '100', '']]],
      ['turnover and its kind', [['تاریخ', 'گردش', 'تشخیص'], ['1405/06/15', '500', 'بس'], ['1405/06/15', '100', 'بد']]],
      ['received and paid', [['تاریخ', 'دریافت', 'پرداخت'], ['1405/06/15', '500', ''], ['1405/06/15', '', '100']]],
      ['amounts received and paid', [['زمان تراکنش', 'مبلغ دریافتی', 'مبلغ پرداختی'], ['1405/06/15 10:20', '500', '0'], ['1405/06/15 11:20', '0', '100']]],
      ['letters with tatweel and Arabic forms', [['تـاريخ', 'واريـز', 'برداشت'], ['1405/06/15', '500', ''], ['1405/06/15', '', '100']]],
      ['an empty date column beside a filled one', [['تاریخ', 'تاریخ مؤثر', 'واریز', 'برداشت'], ['', '1405/06/15', '500', ''], ['', '1405/06/15', '', '100']]],
      ['a withdrawal written as a negative deposit', [['تاریخ', 'واریز'], ['1405/06/15', '500'], ['1405/06/15', '100-']]],
    ];
    for (const [label, lines] of both) expect(short(tableOf(lines)), label).toEqual([['2026-09-06', 'receipt', 500], ['2026-09-06', 'payment', 100]]);
  });

  it('counts the lines from the top of the sheet, also when its first ones are empty', async () => {
    const book = xlsx.utils.book_new();
    const sheet = xlsx.utils.sheet_add_aoa({}, [['تاریخ', 'واریز'], ['1405/06/15', 10], ['', 10]], { origin: 'B4' });
    xlsx.utils.book_append_sheet(book, sheet, 'گردش');
    const reading = readStatementRows(await readStatementTable(xlsx.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer));
    expect([reading.rows[0].line, reading.skipped[0].line]).toEqual([5, 6]);
  });

  it('reads a date that Excel holds as a date, whatever its format', async () => {
    const sheet = xlsx.utils.aoa_to_sheet([['تاریخ', 'واریز'], [46271.25, 10]]);
    sheet.A2.z = 'dd-mmm-yy';
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, sheet, 'گردش');
    expect(short(await readStatementTable(xlsx.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer))).toEqual([['2026-09-06', 'receipt', 10]]);
  });

  it('reads a text file in the encoding it is written in', async () => {
    const text = 'تاریخ,واریز\n1405/06/15,2500000\n';
    const wide = new Uint8Array([0xff, 0xfe, ...[...text].flatMap(c => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);
    expect(short(await readStatementTable(wide.buffer))).toEqual([['2026-09-06', 'receipt', 2_500_000]]);
    // «تاریخ,واریز» in Windows-1256
    const old = new Uint8Array([0xca, 0xc7, 0xd1, 0xed, 0xce, 0x2c, 0xe6, 0xc7, 0xd1, 0xed, 0xd2, 0x0a, ...new TextEncoder().encode('1405/06/15,2500000\n')]);
    expect(short(await readStatementTable(old.buffer))).toEqual([['2026-09-06', 'receipt', 2_500_000]]);
  });

  it('gives a line the same key wherever it stands in the file', () => {
    const lines = [['1405/06/15', '500', '77001', '900'], ['1405/06/15', '500', '77002', '1400'], ['1405/06/15', '500', '', ''], ['1405/06/15', '500', '', '']];
    const keys = (body: unknown[][]) => readStatementRows(tableOf([['تاریخ', 'واریز', 'شماره پیگیری', 'مانده'], ...body])).rows.map(r => r.key);
    expect(keys(lines)).toEqual(['2026-09-06 +500 77001/900/', '2026-09-06 +500 77002/1400/', '2026-09-06 +500 //', '2026-09-06 +500 //#2']);
    expect(keys([...lines].reverse()).sort()).toEqual(keys(lines).sort());
    // without a number or a balance the text tells two lines apart
    const told = (body: unknown[][]) => readStatementRows(tableOf([['تاریخ', 'واریز', 'شرح'], ...body])).rows.map(r => [r.key, r.description]);
    const texts = [['1405/06/15', '500', 'چک 445566'], ['1405/06/15', '500', 'چک 445567'], ['1405/06/15', '500', 'حواله علی'], ['1405/06/15', '500', 'حواله رضا']];
    expect(told([...texts].reverse()).sort()).toEqual(told(texts).sort());
    expect(new Set(told(texts).map(([key]) => key)).size).toBe(4);
  });

  it('reads days without their century in the one order that fits the whole column', () => {
    const read = (days: string[]) => days.map(dayReader(days));
    expect(read(['02/06/05', '25/06/05'])).toEqual(['2026-08-24', '2026-09-16']);
    expect(read(['05/06/02', '05/06/25'])).toEqual(['2026-08-24', '2026-09-16']);
    expect(read(['05/06/02', '05/06/03'])).toEqual(['2026-08-24', '2026-08-25']);
  });

  it('takes the minus of a whole withdrawal column for its side, and one among plus amounts for a return', () => {
    const headers = ['تاریخ', 'شرح', 'واریز', 'برداشت', 'مانده'];
    expect(short(tableOf([headers, ['1405/06/15', '', '', '-100', '900'], ['1405/06/16', '', '', '(200)', '700'], ['1405/06/16', '', '50', '', '750']])))
      .toEqual([['2026-09-06', 'payment', 100], ['2026-09-07', 'payment', 200], ['2026-09-07', 'receipt', 50]]);
    expect(short(tableOf([headers, ['1405/06/15', '', '', '100', '900'], ['1405/06/16', 'برگشت', '', '-100', '1000']])))
      .toEqual([['2026-09-06', 'payment', 100], ['2026-09-07', 'receipt', 100]]);
    // the balance says that the minus is no return here, so nothing tells what the signs of this column mean
    const against = readStatementRows(tableOf([headers, ['1405/06/15', '', '', '100', '900'], ['1405/06/16', '', '', '-100', '800']]));
    expect([against.rows.length, against.skipped.length]).toEqual([0, 2]);
  });

  it('never takes the side of the balance for the side of the row', () => {
    const overdrawn = tableOf([
      ['تاریخ', 'شرح', 'نوع', 'مبلغ', 'مانده', 'تشخیص مانده'], ['1405/06/15', '', 'برداشت', '500', '1000', 'بس'], ['1405/06/16', '', 'برداشت', '1200', '200', 'بد'],
    ]);
    expect(overdrawn.columns).toMatchObject({ direction: 2, balance: 4, balanceSide: 5 });
    expect(readStatementRows(overdrawn).rows.map(r => [r.type, r.balance])).toEqual([['payment', 1000], ['payment', -200]]);
    // nothing but the balance says which side a row is on
    const alone = tableOf([['تاریخ', 'مبلغ', 'مانده', 'تشخیص'], ['1405/06/15', '500', '1000', 'بس'], ['1405/06/16', '300', '700', 'بس'], ['1405/06/17', '100', '800', 'بس']]);
    expect(alone.columns.direction).toBeUndefined();
    const reading = readStatementRows(alone);
    expect([reading.sideUnknown, reading.rows.map(r => [r.type, r.amount]), reading.skipped.map(s => [s.line, s.reason])]).toEqual([false, [['payment', 300], ['receipt', 100]], [[2, 'no_direction']]]);
    const upward = tableOf([['تاریخ', 'مبلغ', 'مانده'], ['1405/06/17', '100', '800'], ['1405/06/16', '300', '700'], ['1405/06/15', '500', '1000']]);
    expect(short(upward)).toEqual([['2026-09-08', 'receipt', 100], ['2026-09-07', 'payment', 300]]);
  });

  it('does not read the side of a row from the words of its kind when the balance says another one', () => {
    const table = tableOf([
      ['تاریخ', 'نوع تراکنش', 'مبلغ', 'مانده'],
      ['1405/06/15', 'واریز', '100', '1100'], ['1405/06/16', 'پرداخت سود سپرده', '50', '1150'], ['1405/06/17', 'برداشت', '20', '1130'], ['1405/06/18', 'واریز به شخص', '30', '1100'],
    ]);
    const reading = readStatementRows(table);
    // «واریز به شخص» names no side, so the balance does
    expect(reading.rows.map(r => [r.type, r.amount])).toEqual([['receipt', 100], ['receipt', 50], ['payment', 20], ['payment', 30]]);
    const opposed = [['واریز', '100', '1100'], ['واریز', '50', '1150'], ['برداشت', '20', '1130'], ['واریز', '30', '1100'], ['برداشت', '40', '1060'], ['واریز', '5', '1065']];
    expect(told([['تاریخ', 'نوع تراکنش', 'مبلغ', 'مانده'], ...onDays(opposed)])).toEqual([[100, 50, -20, -40, 5], [[5, 'side_conflict']]]);
    expect(readStatementRows(tableOf([['تاریخ', 'نوع تراکنش', 'مبلغ'], ['1405/06/15', 'واریز', '100'], ['1405/06/16', 'پرداخت سود سپرده', '50']])).skipped).toMatchObject([{ line: 3, reason: 'no_direction' }]);
  });

  it('takes the rarer sign of a column for a return, whatever a footer or the first rows hold', () => {
    const headers = ['تاریخ', 'شرح', 'برداشت', 'واریز'];
    const rows = [['', '-100', ''], ['', '-200', ''], ['', '', '500'], ['برگشت خرید', '200', ''], ['', '-40', ''], ['', '-60', '']];
    expect(told([headers, ...onDays(rows), ['جمع', '', '400', '500']])).toEqual([[-100, -200, 500, 200, -40, -60], [[8, 'both_sides']]]);
    // three amounts do not show which sign is the rarer one
    expect(told([headers, ...onDays(rows.slice(0, 4))])).toEqual([[500], [[2, 'no_direction'], [3, 'no_direction'], [5, 'no_direction']]]);
    // the only withdrawal of a file is one that the bank gave back, which its balance says
    const alone = readStatementRows(tableOf([[...headers, 'مانده'], ['1405/06/15', '', '', '600', '600'], ['1405/06/16', 'برگشت کارمزد', '-1', '', '601']]));
    expect([alone.rows.map(r => r.amount), alone.skipped.map(s => s.reason)]).toEqual([[600], ['no_direction']]);
  });

  it('reads one amount column by its signs only when the balance does not go against them', () => {
    const headers = ['تاریخ', 'مبلغ', 'مانده'];
    // plus amounts go up and down alike, so they have no side of their own and the minus is a return
    expect(told([headers, ...onDays([['500', '1500'], ['100', '1400'], ['50', '1350'], ['70', '1420'], ['-50', '1470']])])).toEqual([[-100, -50, 70, 50], [[2, 'no_direction']]]);
    // an account below zero written without its sign, or withdrawals and one return: nothing tells which
    expect(told([headers, ...onDays([['500', '1500'], ['100', '1400'], ['50', '1350'], ['-50', '1400']])])).toEqual([[], [2, 3, 4, 5].map(line => [line, 'no_direction'])]);
    expect(told([headers, ...onDays([['500', '1500'], ['-100', '1400'], ['50', '1350']]), ['جمع', '-100', '']])).toEqual([[-100], [[2, 'no_direction'], [4, 'side_conflict'], [5, 'no_date']]]);
  });

  it('keeps the signs of an overdrawn account whose balance is written without a sign', () => {
    expect(told([['تاریخ', 'مبلغ', 'مانده'], ...onDays([['-100', '600'], ['200', '400'], ['-50', '450']])])).toEqual([[-100, 200, -50], []]);
    expect(told([['تاریخ', 'برداشت', 'واریز', 'مانده'], ...onDays([['-100', '', '600'], ['', '200', '400'], ['-50', '', '450']])])).toEqual([[-100, 200, -50], []]);
  });

  it('knows the balance that stands before each row by the days of the file', () => {
    expect(told([['تاریخ', 'مبلغ', 'مانده'], ...onDays([['-100', '1000'], ['200', '900'], ['-50', '1100'], ['70', '1050']])])).toEqual([[-100, 200, -50, 70], []]);
  });

  it('takes the sign of an amount before the word of its kind when withdrawals have a minus', () => {
    const rows = [['واریز', '500', '1500'], ['واریز به شخص', '-30', '1470'], ['واریز به شخص', '-20', '1450'], ['برداشت', '-100', '1350']];
    expect(told([['تاریخ', 'نوع تراکنش', 'مبلغ'], ...onDays(rows.map(r => r.slice(0, 2)))])).toEqual([[500, -30, -20, -100], []]);
    expect(told([['تاریخ', 'نوع تراکنش', 'مبلغ', 'مانده'], ...onDays(rows)])).toEqual([[500, -30, -20, -100], []]);
    // words beside amounts without a sign: the minus is a return, and «واریز به شخص» alone names no side
    expect(told([['تاریخ', 'نوع تراکنش', 'مبلغ'], ...onDays([['برداشت', '40'], ['برداشت', '60'], ['واریز', '90'], ['برداشت', '-60'], ['واریز به شخص', '30']])]))
      .toEqual([[-40, -60, 90, 60], [[6, 'no_direction']]]);
  });

  it('does not let a misleading word turn a balance that went through zero', () => {
    expect(told([['تاریخ', 'نوع', 'مبلغ', 'مانده'], ...onDays([['مانده از قبل', '', '300'], ['واریز', '500', '200'], ['واریز به شخص', '100', '100'], ['انتقال', '50', '50']])]))
      .toEqual([[500, -100, -50], [[2, 'no_amount']]]);
  });

  it('reads no row from a side that may belong to the balance', () => {
    const rows = [['500', '1000', 'بس'], ['200', '1200', 'بس'], ['300', '1500', 'بس']];
    expect(told([['تاریخ', 'مبلغ', 'مانده', 'تشخیص مانده'], ...onDays(rows)])).toEqual([[200, 300], [[2, 'no_direction']]]);
    expect(told([['تاریخ', 'مبلغ', 'مانده', 'تشخیص'], ...onDays(rows)])).toEqual([[200, 300], [[2, 'no_direction']]]);
    // with no change of the balance to ask, nothing is read and nothing is said to be a deposit
    const alone = readStatementRows(tableOf([['تاریخ', 'مبلغ', 'مانده', 'تشخیص'], ...onDays(rows.slice(0, 1))]));
    expect([alone.rows, alone.sideUnknown, alone.skipped.map(s => s.reason)]).toEqual([[], false, ['no_direction']]);
    // the row's own side beside an overdraft without a sign explains these balances as well as the balance's side does
    expect(told([['تاریخ', 'مبلغ', 'مانده', 'بد/بس'], ...onDays([['5602', '398', 'بس'], ['70', '328', 'بس']])])).toEqual([[], [[2, 'no_direction'], [3, 'no_direction']]]);
    // a column of the kind stands beside it: the side that always agrees with it is the row's
    expect(told([['تاریخ', 'نوع', 'مبلغ', 'مانده', 'بد/بس'], ...onDays([['برداشت', '100', '900', 'بد'], ['واریز', '70', '970', 'بس'], ['واریز به شخص', '20', '950', 'بد']])])).toEqual([[-100, 70, -20], []]);
  });

  it('asks the balances whether the side beside them is theirs or the row\'s', () => {
    const rows = [['100', '900', 'بد'], ['50', '850', 'بد'], ['70', '920', 'بس'], ['20', '900', 'بد'], ['30', '870', 'بد'], ['10', '880', 'بس']];
    const ofTheRow = tableOf([['تاریخ', 'مبلغ', 'مانده', 'بد/بس'], ...rows.map((r, i) => [`1405/06/${15 + i}`, ...r])]);
    expect([ofTheRow.columns.direction, ofTheRow.columns.balanceSide]).toEqual([3, undefined]);
    const reading = readStatementRows(ofTheRow);
    expect([reading.rows.map(r => [r.type, r.amount]), reading.rows.at(-1)?.balance, reading.skipped]).toEqual([
      [['payment', 100], ['payment', 50], ['receipt', 70], ['payment', 20], ['payment', 30], ['receipt', 10]], 880, [],
    ]);
  });

  it('does not guess the side from a balance that lost its sign on the way through zero', () => {
    const rows: [string, string, string, string][] = [['1405/06/15', 'واریز', '100', '300'], ['1405/06/16', 'برداشت', '500', '200'], ['1405/06/17', 'برداشت', '50', '250'], ['1405/06/18', 'واریز', '100', '150'], ['1405/06/19', 'واریز', '400', '250']];
    const named = readStatementRows(tableOf([['تاریخ', 'نوع', 'مبلغ', 'مانده'], ...rows]));
    expect([named.rows.map(r => r.type), named.skipped]).toEqual([['receipt', 'payment', 'payment', 'receipt', 'receipt'], []]);
    const unnamed = readStatementRows(tableOf([['تاریخ', 'مبلغ', 'مانده'], ...rows.map(([day, , amount, balance]) => [day, amount, balance])]));
    expect([unnamed.rows, unnamed.sideUnknown, unnamed.skipped.map(s => s.reason)]).toEqual([[], false, Array(5).fill('no_direction')]);
  });

  const columns = ['تاریخ', 'برداشت', 'واریز', 'مانده'];
  const word = ['تاریخ', 'نوع', 'مبلغ', 'مانده'];

  it('asks the balance about returned amounts that stand alone in their column', () => {
    expect(told([columns, ...onDays([['500', '', '9500'], ['', '-200', '9300'], ['', '-100', '9200'], ['50', '', '9150']])])).toEqual([[-500, -200, -100, -50], []]);
    expect(told([columns, ...onDays([['', '500', '9500'], ['-200', '', '9700'], ['-100', '', '9800'], ['', '50', '9850']])])).toEqual([[500, 200, 100, 50], []]);
    // more returned amounts than others: the balance decides, and without one the column is left for the user
    const rows = [['', '1000', '5000'], ['', '-200', '4800'], ['', '-300', '4500'], ['50', '', '4450']];
    expect(told([columns, ...onDays(rows)])).toEqual([[1000, -200, -300, -50], []]);
    expect(told([columns.slice(0, 3), ...onDays(rows.map(r => r.slice(0, 2)))])).toEqual([[1000, -50], [3, 4].map(line => [line, 'no_direction'])]);
  });

  it('does not take deposits that the bank writes with a minus for returned ones', () => {
    const rows = [['واریز', '-500', '1400'], ['برداشت', '50', '1350'], ['واریز', '-200', '1550']];
    expect(told([word, ...onDays(rows)])).toEqual([[500, -50, 200], []]);
    const many = Array.from({ length: 12 }, (_, i) => (i % 3 === 0 ? ['واریز', `-${i + 10}`] : ['برداشت', `${i + 10}`]));
    expect(told([word.slice(0, 3), ...onDays(many)])[0]).toEqual(many.map(([kind, amount], i) => (kind === 'واریز' ? i + 10 : -Number(amount))));
    // two of them, or a word beside them that names no side: either is possible
    expect(told([word.slice(0, 3), ...onDays([['واریز', '-500'], ['واریز', '-200'], ['انتقال', '100']])])[0]).toEqual([]);
  });

  it('keeps the kind of each row beside a side of the balance, also when the balance stands before the row', () => {
    const lines = [['واریز', '2000', '60000', 'بس'], ['واریز', '7000', '62000', 'بس'], ['برداشت', '9000', '69000', 'بس']].map(r => ['1405/06/15', ...r]);
    expect(told([[...word, 'بد/بس'], ...lines])).toEqual([[2000, 7000, -9000], []]);
  });

  it('lets the clear words say that the balance stands before each row of one day', () => {
    const rows = [['برداشت', '100', '1000 بس'], ['واریز', '300', '900 بس'], ['واریز به شخص', '50', '1200 بس'], ['برداشت', '70', '1150 بس'], ['سایر', '20', '1080 بس'], ['برداشت', '20', '1060 بس']];
    expect(told([word, ...rows.map(r => ['1405/06/15', ...r])])).toEqual([[-100, 300, -50, -70, -20, -20], []]);
  });

  it('reads amounts without a side by a balance that says on which side of zero it is', () => {
    const rows = [['500', '1500'], ['100', '1400'], ['50', '1350'], ['70', '1280'], ['-50', '1330'], ['30', '1300']];
    expect(told([['تاریخ', 'مبلغ', 'مانده', 'تشخیص مانده'], ...onDays(rows.map(r => [...r, 'بس']))])).toEqual([[-100, -50, -70, 50, -30], [[2, 'no_direction']]]);
  });

  it('says so when the balances go against the columns, and still reads the columns', () => {
    const reading = readStatementRows(tableOf([['تاریخ', 'بدهکار', 'بستانکار', 'مانده'], ...onDays([['500', '', '1500'], ['', '200', '1300'], ['', '2300', '-1000'], ['50', '', '-950']])]));
    expect([reading.rows.map(r => r.type), reading.againstBalance]).toEqual([['payment', 'receipt', 'receipt', 'payment'], true]);
    expect(readStatementRows(tableOf([columns, ...onDays([['', '500', '1500'], ['200', '', '1300'], ['2300', '', '-1000'], ['', '50', '-950']])])).againstBalance).toBe(false);
  });

  it('reads the rows again by the columns the user picks when the side beside the balance is in doubt', () => {
    const table = tableOf([['تاریخ', 'زمان ثبت', 'مبلغ', 'مانده', 'بد/بس'], ['1405/06/15', '1405/06/15', '500', '1000', 'بس'], ['', '1405/06/16', '200', '1200', 'بس'], ['', '1405/06/17', '300', '1500', 'بس']]);
    expect(table.sideInDoubt).toBe(true);
    expect(readStatementRows(table, { ...table.columns, date: 1 }).rows.map(r => r.amount)).toEqual([200, 300]);
  });

  it('measures the first row from the opening balance', () => {
    const table = tableOf([['تاریخ', 'شرح', 'مبلغ', 'مانده'], ['1405/06/14', 'مانده از قبل', '', '1000'], ['1405/06/15', '', '300', '700'], ['1405/06/16', '', '100', '800']]);
    const reading = readStatementRows(table);
    expect([reading.rows.map(r => [r.type, r.amount]), reading.skipped.map(s => s.reason)]).toEqual([[['payment', 300], ['receipt', 100]], ['no_amount']]);
  });

  it('leaves amounts without a word aside when the withdrawals beside them have no minus', () => {
    const rows = [['90000', 'برداشت'], ['500000', 'واریز'], ['5000', 'کارمزد'], ['70000', 'برداشت'], ['5000', 'کارمزد'], ['-5000', 'کارمزد'], ['20000', 'برداشت']];
    expect(told([['تاریخ', 'مبلغ', 'نوع تراکنش'], ...onDays(rows)])).toEqual([[-90000, 500000, -70000, -20000], [[4, 'no_direction'], [6, 'no_direction'], [7, 'no_direction']]]);
  });

  it('keeps the signs when an account without signs goes on below a balance of exactly zero', () => {
    const rows = [['-200', '800'], ['-300', '500'], ['-500', '0'], ['-300', '300'], ['100', '200'], ['-200', '400'], ['50', '350']];
    expect(told([['تاریخ', 'مبلغ', 'مانده'], ...onDays(rows)])).toEqual([[-200, -300, -500, -300, 100, -200, 50], []]);
    const words = [['200', 'برداشت', '800'], ['300', 'برداشت', '500'], ['500', 'انتقال', '0'], ['300', 'برداشت', '300'], ['100', 'واریز', '200'], ['200', 'انتقال', '400'], ['50', 'واریز', '350']];
    expect(told([['تاریخ', 'مبلغ', 'نوع تراکنش', 'مانده'], ...onDays(words)])[0]).toEqual([-200, -300, -500, -300, 100, -200, 50]);
  });

  it('never takes the side of an account for the name of a kind of transaction', () => {
    const rows = [['500', 'بد', '500'], ['300', 'بد', '800'], ['-100', 'بد', '700'], ['200', 'بد', '900'], ['400', 'بد', '1300'], ['-50', 'بد', '1250'], ['100', 'بد', '1350'], ['-70', 'بد', '1280']];
    expect(told([['تاریخ', 'مبلغ', 'بد/بس', 'مانده'], ...onDays(rows)])).toEqual([[-500, -300, 100, -200, -400, 50, -100, 70], []]);
    expect(told([['تاریخ', 'مبلغ', 'بد/بس', 'مانده'], ...onDays([['400', 'بد', '400'], ['300', 'بد', '700'], ['250', 'بد', '950'], ['600', 'بد', '1550']])])).toEqual([[-400, -300, -250, -600], []]);
  });

  it('reads a file with one word and several returned amounts', () => {
    const rows = Array.from({ length: 12 }, (_, i) => [i === 3 || i === 8 ? '-70' : String(100 + i), 'واریز']);
    const [read, skipped] = told([['تاریخ', 'مبلغ', 'نوع تراکنش'], ...onDays(rows)]);
    expect([read.length, read[3], read[8], skipped]).toEqual([12, -70, -70, []]);
  });

  it('reads the few rows whose kind names a side when most of them are fees or transfers', () => {
    const rows = [['برداشت', '90000'], ['واریز', '700000'], ['کارمزد', '5000'], ['کارمزد', '5000'], ['خرید', '15000'], ['چک', '20000'], ['برداشت', '60000']];
    expect(told([['تاریخ', 'نوع تراکنش', 'مبلغ'], ...onDays(rows)])).toEqual([[-90000, 700000, -60000], [4, 5, 6, 7].map(line => [line, 'no_direction'])]);
  });

  it('reads the side that a bank writes in the cell of the amount', () => {
    expect(told([['تاریخ', 'مبلغ'], ...onDays([['500,000 بس'], ['200,000 بد'], ['90,000 بد']])])).toEqual([[500000, -200000, -90000], []]);
    expect(told([['Date', 'Amount', 'Balance'], ...onDays([['500 CR', '1500'], ['200 DR', '1300'], ['90 DR', '1210']])])).toEqual([[500, -200, -90], []]);
  });

  it('does not turn the rows of one day over for one that was entered late', () => {
    const rows = [['500', '1500'], ['200', '1300'], ['100', '1200'], ['700', '1900'], ['50', '1850'], ['30', '1820']];
    const lines = rows.map((r, i) => [i === 5 ? '1405/06/05' : '1405/06/06', ...r]);
    expect(told([['تاریخ', 'مبلغ', 'مانده'], ...lines])[0]).toEqual([]);
  });

  it('does not take the opening balance written in the column of deposits for a deposit', () => {
    const rows = [['مانده از قبل', '', '5000', '5000'], ['خرید', '200', '', '4800'], ['مانده حساب قبلی', '', '4800', '9600']];
    expect(told([['تاریخ', 'شرح', 'بدهکار', 'بستانکار', 'مانده'], ...onDays(rows)])).toEqual([[-200, 4800], [[2, 'opening']]]);
  });

  it('keeps the tracking or cheque column whose rows mostly have no number', () => {
    const rows = Array.from({ length: 80 }, (_, i) => ['1405/06/15', '10', i > 64 && i % 5 === 0 ? String(500_100 + i) : i % 2 ? '0' : '-', String(9_000 + i), i === 70 ? '77120' : '0']);
    const table = tableOf([['تاریخ', 'واریز', 'شماره پیگیری', 'شماره سند', 'شماره چک'], ...rows]);
    expect(table.columns).toMatchObject({ tracking: 2, cheque: 4 });
    expect(readStatementRows(table).rows[70]).toMatchObject({ tracking: '500170', chequeNumber: '77120' });
  });

  it('reads the balance after a row, not the one before it', () => {
    expect(tableOf([['تاریخ', 'واریز', 'مانده قبل', 'مانده بعد'], ['1405/06/15', '10', '0', '10']]).columns.balance).toBe(3);
  });

  it('turns a file in tomans into rials', () => {
    const inHeader = tableOf([['تاریخ', 'مبلغ واریز (تومان)', 'مانده'], ['1405/06/15', '500', '900']]);
    expect(inHeader.inToman).toBe(true);
    expect(readStatementRows(inHeader).rows).toMatchObject([{ amount: 5000, balance: 9000 }]);
    expect(tableOf([['مبلغ‌ها به تومان است', ''], ['تاریخ', 'واریز'], ['1405/06/15', '500']]).inToman).toBe(true);
    expect(tableOf([['حساب تومان', ''], ['تاریخ', 'واریز (ریال)'], ['1405/06/15', '500']]).inToman).toBe(false);
  });
});
