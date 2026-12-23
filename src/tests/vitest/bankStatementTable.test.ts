import { describe, expect, it } from 'vitest';
import * as xlsx from 'xlsx';
import { balanceOf, numberOf, statementDay } from '../../components/accounting/reconciliation/bankStatementCells';
import {
  findStatementTable, firstStatementTable, readStatementFile, readStatementRows, statementTableAt, type StatementTable,
} from '../../components/accounting/reconciliation/bankStatementTable';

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
      '05/06/15', '15/06/05', '050615', 50615, '14050615143000', '140506151430', '15 شهریور 1405', '۱۵ شهریورماه ۱۴۰۵', '\u200e1405/06/15',
    ];
    for (const day of days) expect(statementDay(day), String(day)).toBe('2026-09-06');
    for (const day of ['', 'جمع', '1405/13/40', 12, null, 1500000, 99999, '1405/06', '15 چیزی 1405']) expect(statementDay(day), String(day)).toBeNull();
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
    expect(tableOf([['تاریخ', 'واریز', 'سایر', 'کد تراکنش'], ...rows]).columns.tracking).toBe(3);
  });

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
    expect(keys(lines)).toEqual(['2026-09-06 +500 77001/900', '2026-09-06 +500 77002/1400', '2026-09-06 +500 /', '2026-09-06 +500 /#2']);
    expect(keys([...lines].reverse()).sort()).toEqual(keys(lines).sort());
  });
});
