import { describe, expect, it } from 'vitest';
import * as xlsx from 'xlsx';
import {
  readStatementRows, readStatementTable, statementDay, statementTableOf, type StatementTable,
} from '../../components/accounting/reconciliation/bankStatementTable';

/** v12 (full review fixes, package 7): the table of a bank's file is found, read by its own headers, and nothing is dropped in silence */

const fileOf = (lines: unknown[][], sheet = 'Sheet1'): ArrayBuffer => {
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(lines), sheet);
  return xlsx.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
};
const tableOf = (lines: unknown[][]): StatementTable => {
  const table = statementTableOf('Sheet1', lines);
  if (!table) throw new Error('no header row was found');
  return table;
};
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
    expect(table.columns).toMatchObject({ date: 0, tracking: 1, deposit: 4, withdrawal: 5 });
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

  it('looks for the table on the next sheet and names what is missing when there is none', async () => {
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['راهنما'], ['این برگه جدول ندارد']]), 'راهنما');
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['تاریخ', 'واریز'], ['1405/06/15', 10]]), 'گردش');
    expect((await readStatementTable(xlsx.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)).sheetName).toBe('گردش');
    await expect(readStatementTable(fileOf([['الف', 'ب'], [1, 2]]))).rejects.toThrow('سطر عنوان ستون‌ها');
    await expect(readStatementTable(fileOf([[]]))).rejects.toThrow('خالی');
  });

  it('reads the day in every way a bank writes it', () => {
    for (const day of ['1405/06/15', '1405-6-15', '14050615', '۱۴۰۵/۰۶/۱۵ ۱۴:۳۰', '14:30 1405/06/15', '15/06/1405', '2026-09-06T08:00:00Z', '2026/09/06', 46271, 46271.6]) {
      expect(statementDay(day), String(day)).toBe('2026-09-06');
    }
    for (const day of ['', 'جمع', '1405/13/40', 12, null]) expect(statementDay(day), String(day)).toBeNull();
  });
});
