import { describe, expect, it } from 'vitest';
import { readStatementRows } from '../../components/accounting/reconciliation/bankStatementRows';
import { findStatementTable } from '../../components/accounting/reconciliation/bankStatementTable';

/** v12 (full review fixes, package 7): the words, signs and balances that tell the side of a row in a bank's file. */
describe('the side of a row of a bank statement', () => {
  const told = (lines: unknown[][]) => {
    const { rows, skipped } = readStatementRows(findStatementTable([{ name: 'Sheet1', lines }], 0));
    return [rows.map(r => (r.type === 'receipt' ? r.amount : -r.amount)), skipped.map(s => [s.line, s.reason])];
  };
  const onDays = (rows: string[][]) => rows.map((r, i) => [`1405/06/${15 + i}`, ...r]);

  it('keeps the signs when an account without signs goes on below a balance of exactly zero', () => {
    const rows = [['-200', '800'], ['-300', '500'], ['-500', '0'], ['-300', '300'], ['100', '200'], ['-200', '400'], ['50', '350']];
    expect(told([['تاریخ', 'مبلغ', 'مانده'], ...onDays(rows)])).toEqual([[-200, -300, -500, -300, 100, -200, 50], []]);
    const words = [['200', 'برداشت', '800'], ['300', 'برداشت', '500'], ['500', 'انتقال', '0'], ['300', 'برداشت', '300'], ['100', 'واریز', '200'], ['200', 'انتقال', '400'], ['50', 'واریز', '350']];
    expect(told([['تاریخ', 'مبلغ', 'نوع تراکنش', 'مانده'], ...onDays(words)])[0]).toEqual([-200, -300, -500, -300, 100, -200, 50]);
  });

  it('never takes the side of an account for the name of a kind of transaction', () => {
    const rows = [['500', 'بد', '500'], ['300', 'بد', '800'], ['-100', 'بد', '700'], ['200', 'بد', '900'], ['400', 'بد', '1300'], ['-50', 'بد', '1250'], ['100', 'بد', '1350'], ['-70', 'بد', '1280']];
    expect(told([['تاریخ', 'مبلغ', 'بد/بس', 'مانده'], ...onDays(rows)])).toEqual([[-300, 100, -200, -400, 50, -100, 70], [[2, 'no_direction']]]);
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

  it('does not take the name of a fee, a return or a transfer for the side of its row', () => {
    const rows = [['خرید', '500', '8500'], ['کارمزد واریز', '5', '8495'], ['انتقال', '900', '9395'], ['خرید', '120', '9275'], ['برگشت برداشت', '70', '9345'], ['قبض', '45', '9300'], ['خرید', '88', '9212']];
    const headers = ['تاریخ', 'نوع تراکنش', 'مبلغ', 'مانده'];
    const sides = [-1, -1, 1, -1, 1, -1, -1];
    const amounts = rows.map((r, i) => sides[i] * Number(r[1]));
    expect(told([headers, ...onDays(rows)])).toEqual([amounts.slice(1), [[2, 'no_direction']]]);
    const signed = rows.map((r, i) => [r[0], String(amounts[i]), r[2]]);
    expect(told([headers, ...onDays(signed)])).toEqual([amounts, []]);
    expect(told([headers.slice(0, 3), ...onDays(signed.map(r => r.slice(0, 2)))])).toEqual([amounts, []]);
    // «واریز پایا» is money sent to another bank here; it is never read as a deposit
    const sent = [['خرید', '-500', '8500'], ['واریز پایا', '-5000', '3500'], ['انتقال', '900', '4400'], ['خرید', '-120', '4280'], ['قبض', '-45', '4235'], ['خرید', '-88', '4147']];
    expect(told([headers, ...onDays(sent)])).toEqual([[-500, -5000, 900, -120, -45, -88], []]);
    expect(told([headers.slice(0, 3), ...onDays(sent.map(r => r.slice(0, 2)))])).toEqual([[-500, 900, -120, -45, -88], [[3, 'no_direction']]]);
    expect(told([headers, ...onDays(sent.map(r => [r[0], r[1].replace('-', ''), r[2]]))])).toEqual([[900, -120, -45, -88], [[2, 'no_direction'], [3, 'side_conflict']]]);
  });

  it('knows bare sides away from the balance for the side of the account when the amounts or balances say so', () => {
    const rows = [['-500', 'بس', '8500'], ['-120', 'بس', '8380'], ['-45', 'بس', '8335'], ['-88', 'بس', '8247']];
    expect(told([['تاریخ', 'مبلغ', 'تشخیص', 'مانده'], ...onDays(rows)])).toEqual([[-500, -120, -45, -88], []]);
    expect(told([['تاریخ', 'مبلغ', 'تشخیص', 'مانده'], ...onDays(rows.map(r => [r[0].slice(1), r[1], r[2]]))])).toEqual([[-120, -45, -88], [[2, 'no_direction']]]);
    // without a balance the word of every row may be the side of the row or of the account
    expect(told([['تاریخ', 'مبلغ', 'شعبه', 'تشخیص'], ...onDays(rows.map(r => [r[0], 'مرکزی', r[1]]))])[0]).toEqual([]);
  });

  it('reads a list of withdrawals alone, also one that the bank filtered', () => {
    const headers = (side: string) => ['تاریخ', 'مبلغ', side, 'مانده'];
    const rows = [['120,000', 'بد', '4,880,000'], ['45,000', 'بد', '4,835,000'], ['88,000', 'بد', '4,747,000']];
    for (const side of ['تشخیص', 'بد/بس']) expect(told([headers(side), ...onDays(rows)])).toEqual([[-120_000, -45_000, -88_000], []]);
    // the deposits between them are hidden, and one balance happens to have risen by the amount of its own row
    const filtered = [['800,000', 'بد', '11,300,000'], ['300,000', 'بد', '11,600,000'], ['600,000', 'بد', '11,000,000'], ['700,000', 'بد', '10,300,000'], ['550,000', 'بد', '9,100,000']];
    expect(told([headers('بد/بس'), ...onDays(filtered)])).toEqual([[-800_000, -600_000, -700_000, -550_000], [[3, 'side_conflict']]]);
    // with no row hidden it may as well be an account in debt with one withdrawal, so the window asks
    const table = findStatementTable([{ name: 'Sheet1', lines: [headers('بد/بس'), ...onDays([...filtered.slice(0, 4), ['550,000', 'بد', '9,750,000']])] }], 0);
    expect([readStatementRows(table).rows, readStatementRows(table).sideColumn]).toEqual([[], 2]);
    // an account that owes its bank all along is known by the deposits among its rows
    const owed = [['500', 'بد', '8500'], ['120', 'بد', '8620'], ['45', 'بد', '8575'], ['88', 'بد', '8663'], ['200', 'بد', '8463'], ['60', 'بد', '8523']];
    expect(told([headers('تشخیص'), ...onDays(owed)])).toEqual([[-120, 45, -88, 200, -60], [[2, 'no_direction']]]);
  });

  it('asks whose side a column right after the balance is when all of it says debit', () => {
    const lines = [['تاریخ', 'مبلغ', 'مانده', 'بد/بس'], ...onDays([['120', '4880', 'بد'], ['45', '4835', 'بد'], ['88', '4747', 'بد']])];
    const table = findStatementTable([{ name: 'Sheet1', lines }], 0);
    const reading = readStatementRows(table);
    expect([reading.rows, reading.sideColumn]).toEqual([[], 3]);
    // the user says that it is the side of the row
    const chosen = readStatementRows(table, { ...table.columns, balanceSide: undefined, direction: 3 });
    expect([chosen.rows.map(r => [r.type, r.amount]), chosen.sideColumn]).toEqual([[['payment', 120], ['payment', 45], ['payment', 88]], null]);
  });

  it('keeps the side of the balance of an account in debt whose rows have their side elsewhere', () => {
    const balances = (lines: unknown[][]) => readStatementRows(findStatementTable([{ name: 'Sheet1', lines }], 0)).rows.map(r => r.balance);
    const rows = [['1200', '', 'بد', '51200'], ['300', '', 'بد', '51500'], ['', '500', 'بد', '51000'], ['700', '', 'بد', '51700'], ['', '900', 'بد', '50800']];
    const lines = [['تاریخ', 'بدهکار', 'بستانکار', 'تشخیص', 'مانده'], ...onDays(rows)];
    expect(told(lines)).toEqual([[-1200, -300, 500, -700, 900], []]);
    expect(balances(lines)).toEqual([-51200, -51500, -51000, -51700, -50800]);
    // a word on every row does the same, on either side of the balance
    const words = [['برداشت', '1200', 'بد', '9200'], ['برداشت', '350', 'بد', '9550'], ['برداشت', '90', 'بد', '9640'], ['برداشت', '2100', 'بد', '11740']];
    for (const order of [[0, 1, 2, 3], [0, 1, 3, 2]]) {
      const file = [['تاریخ', ...order.map(i => ['نوع', 'مبلغ', 'تشخیص', 'مانده'][i])], ...onDays(words.map(r => order.map(i => r[i])))];
      expect(told(file)).toEqual([[-1200, -350, -90, -2100], []]);
      expect(balances(file)).toEqual([-9200, -9550, -9640, -11740]);
    }
  });

  it('reads the sides of a second column beside the side of the balance', () => {
    const headers = ['تاریخ', 'نوع تراکنش', 'مبلغ', 'تشخیص', 'مانده'];
    const listed = [['بدهکار', '1200', 'بس', '88000'], ['بدهکار', '1500', 'بس', '84100'], ['بستانکار', '2600', 'بس', '86700'], ['بدهکار', '1900', 'بس', '81050'], ['بدهکار', '3100', 'بس', '77000']];
    expect(told([headers, ...onDays(listed)])).toEqual([[-1200, -1500, 2600, -1900, -3100], []]);
    // «واریز پایا» is money sent here, as the balances show, so they tell the sides
    let balance = 50000;
    const sent = Array.from({ length: 12 }, (_, i) => {
      balance += i % 4 === 3 ? 700 + i : -(400 + i);
      return [i % 4 === 3 ? 'واریز' : 'واریز پایا', String(i % 4 === 3 ? 700 + i : 400 + i), 'بس', String(balance)];
    });
    expect(told([headers, ...onDays(sent)])[0]).toEqual(sent.slice(1).map((r, i) => ((i + 1) % 4 === 3 ? 1 : -1) * Number(r[1])));
  });

  it('believes a word and a side that say the same of every row', () => {
    const headers = ['تاریخ', 'نوع تراکنش', 'مبلغ', 'تشخیص', 'مانده'];
    const both = [['واریز', '500', 'بس', '8500'], ['واریز', '45', 'بس', '8455'], ['برداشت', '88', 'بد', '8543'], ['واریز', '200', 'بس', '8343'], ['واریز', '310', 'بس', '8033']];
    expect(told([headers, ...onDays(both)])).toEqual([[500, 45, -88, 200, 310], []]);
    // deposits alone, whose balance falls: an account in debt, or «واریز» as the name of money sent, so the window asks
    const deposits = [['واریز', '500', 'بس', '8500'], ['واریز', '45', 'بس', '8455'], ['واریز', '88', 'بس', '8367'], ['واریز', '200', 'بس', '8167'], ['واریز', '310', 'بس', '7857']];
    const reading = readStatementRows(findStatementTable([{ name: 'Sheet1', lines: [headers, ...onDays(deposits)] }], 0));
    expect([reading.rows, reading.sideColumn]).toEqual([[], 3]);
    // «واریز پایا» for money sent, until the last row overdraws the account: the balances follow each other with their own side
    const balances = [5545, 4985, 4572, 3899, 3373, 2994, 2355, 1863, 1518, 913, 455, 144];
    const sent = balances.map((b, i) => ['واریز پایا', String((balances[i - 1] ?? 5845) - b), 'بس', String(b)]);
    expect(told([headers, ...onDays([...sent, ['برداشت', '900', 'بد', '756']])])[0]).toEqual([...sent.slice(1).map(r => -Number(r[1])), -900]);
  });

  it('knows an account in debt by two withdrawals among its rows, and asks when there is one', () => {
    const headers = ['تاریخ', 'مبلغ', 'تشخیص', 'مانده'];
    const two = [['500', 'بد', '8500'], ['120', 'بد', '8620'], ['45', 'بد', '8575'], ['88', 'بد', '8663'], ['200', 'بد', '8463'], ['60', 'بد', '8403'], ['70', 'بد', '8333']];
    expect(told([headers, ...onDays(two)])).toEqual([[-120, 45, -88, 200, 60, 70], [[2, 'no_direction']]]);
    const one = [['500', 'بد', '8500'], ['120', 'بد', '8620'], ['45', 'بد', '8575'], ['88', 'بد', '8487'], ['200', 'بد', '8287']];
    expect(told([headers, ...onDays(one)])[0]).toEqual([]);
    // deposits alone read like withdrawals from an ordinary account, unless a second column says «واریز»; that may be the name of a kind, so the window asks
    const deposits = [['واریز', '500', 'بد', '8500'], ['واریز', '45', 'بد', '8455'], ['واریز', '88', 'بد', '8367'], ['واریز', '200', 'بد', '8167']];
    const table = findStatementTable([{ name: 'Sheet1', lines: [['تاریخ', 'نوع', 'مبلغ', 'تشخیص', 'مانده'], ...onDays(deposits)] }], 0);
    expect([readStatementRows(table).rows, readStatementRows(table).sideColumn]).toEqual([[], 3]);
    // the user says that it is the side of the balance
    expect(readStatementRows({ ...table, otherColumns: null }).rows.map(r => [r.type, r.balance])).toEqual([8500, 8455, 8367, 8167].map(b => ['receipt', -b]));
  });

  it('believes the kinds that name a side over an account below zero only when enough of them agree', () => {
    const headers = ['تاریخ', 'مبلغ', 'نوع تراکنش', 'مانده'];
    let balance = 5000;
    const rows = Array.from({ length: 24 }, (_, i) => {
      const kind = i % 4 === 0 ? 'برداشت' : i % 7 === 0 ? 'واریز' : 'خرید';
      const amount = 100 + 7 * i;
      balance += kind === 'واریز' ? -amount : amount;
      return { cells: [`1405/06/${String(i + 1).padStart(2, '0')}`, String(amount), kind, String(balance)], side: kind === 'واریز' ? amount : -amount };
    });
    expect(told([headers, ...rows.map(r => r.cells)])).toEqual([rows.map(r => r.side), []]);
    expect(told([headers, ...rows.slice(0, 8).map(r => r.cells)])[0]).toEqual([]);
  });

  it('leaves the misleading words of an account that is emptied every day aside', () => {
    const rows = Array.from({ length: 12 }, (_, i) => {
      const amount = String(400 + 37 * Math.floor(i / 2));
      return i % 2 === 0 ? ['واریز', amount, amount] : [i === 5 || i === 9 ? 'واریز پایا' : 'برداشت', amount, '0'];
    });
    const [read, skipped] = told([['تاریخ', 'نوع تراکنش', 'مبلغ', 'مانده'], ...onDays(rows)]) as [number[], unknown[]];
    expect([read.filter((_, i) => i > 0).length, skipped]).toEqual([8, [[2, 'no_direction'], [7, 'side_conflict'], [11, 'side_conflict']]]);
    expect(read).toEqual([-400, 437, -437, 474, 511, -511, 548, 585, -585]);
  });

  it('reads the side of the row beside a column of kinds that names few sides', () => {
    const rows = [['خرید', '500', 'بد', '8500'], ['کارمزد', '5', 'بد', '8495'], ['انتقال', '900', 'بس', '9395'], ['برداشت نقدی', '120', 'بد', '9275'], ['قبض', '45', 'بد', '9230']];
    expect(told([['تاریخ', 'نوع تراکنش', 'مبلغ', 'بد/بس', 'مانده'], ...onDays(rows)])).toEqual([[-500, -5, 900, -120, -45], []]);
    expect(told([['تاریخ', 'نوع تراکنش', 'مبلغ', 'بد/بس'], ...onDays(rows.map(r => r.slice(0, 3)))])).toEqual([[-500, -5, 900, -120, -45], []]);
  });

  it('reads a side written without a space after the number', () => {
    expect(told([['Date', 'Amount', 'Balance'], ...onDays([['500CR', '1500CR'], ['200DR', '1300CR'], ['90DR', '1210CR']])])).toEqual([[500, -200, -90], []]);
    expect(told([['تاریخ', 'مبلغ', 'مانده'], ...onDays([['5000بد', '9000بس'], ['200بس', '9200بس'], ['9500بد', '300بد'], ['500 ریال بد', '800 ریال بد']])])).toEqual([[-5000, 200, -9500, -500], []]);
  });

  it('leaves the rows of an account that passes zero without a sign aside when nothing names their side', () => {
    const rows = [['500', '900'], ['300', '600'], ['200', '400'], ['700', '300'], ['100', '400'], ['250', '650']];
    expect(told([['تاریخ', 'مبلغ', 'مانده'], ...onDays(rows)])[0]).toEqual([]);
    expect(told([['تاریخ', 'مبلغ', 'مانده'], ...onDays(rows.map(r => [`-${r[0]}`, r[1]]))])).toEqual([[-500, -300, -200, -700, -100, -250], []]);
  });
});
