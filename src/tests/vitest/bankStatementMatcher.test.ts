import { describe, expect, it } from 'vitest';
import {
  amountTolerance, matchStatementWithTransactions, newMatchedIdsBySource, newMatchedLines, reconcileStatement, type ReconcileMatchedRow, type StatementRow, type TreasuryTxCandidate,
} from '../../components/accounting/reconciliation/bankStatementMatcher';
import { compareBalances, missingInBank, statementClosing } from '../../components/accounting/reconciliation/bankStatementBalance';

/** v12 (full review fixes, package 7): the match of a statement as a whole, by hand as well, and both sides of what is left */

const line = (rowNo: number, amount: number, more: Partial<StatementRow> = {}): StatementRow => ({ rowNo, amount, date: '2026-09-06', type: 'receipt', description: '', tracking: '', ...more });
const tx = (id: number, amount: number, more: Partial<TreasuryTxCandidate> = {}): TreasuryTxCandidate => ({ id, amount, transactionNumber: `TR-${id}`, date: '2026-09-06', type: 'receipt', ...more });
const pairs = (rows: ReconcileMatchedRow[]) => rows.map(r => [r.rowNo, r.matched.map(t => t.id), r.matchQuality]);

describe('the automatic match of a statement', () => {
  it('gives a row to the line with its own tracking number, whatever the order of the lines', () => {
    const rows = matchStatementWithTransactions([line(1, 500, { tracking: '55551' }), line(2, 500, { tracking: '99991' })], [tx(7, 500, { trackingNumber: '99991' })]);
    expect(pairs(rows)).toEqual([[1, [], 'none'], [2, [7], 'tracking']]);
  });

  it('never matches a row whose own number is another one, and offers it to the user', () => {
    const [row] = matchStatementWithTransactions([line(1, 500, { tracking: '55551' })], [tx(7, 500, { trackingNumber: '99991' })]);
    expect(row).toMatchObject({ matchedTxId: null, matchQuality: 'none', suggestion: { id: 7 } });
  });

  it('gives each row to its nearest line, not to the first line that comes', () => {
    const lines = [line(1, 500, { date: '2026-09-06' }), line(2, 500, { date: '2026-09-08' })];
    expect(pairs(matchStatementWithTransactions(lines, [tx(7, 500, { date: '2026-09-08' })]))).toEqual([[1, [], 'none'], [2, [7], 'amount_date']]);
    expect(pairs(matchStatementWithTransactions([line(1, 500)], [tx(7, 500, { date: '2026-09-09' })]))).toEqual([[1, [], 'none']]);
  });

  it('leaves out voided rows, their reversals and the old cheque rows that are not in the balance', () => {
    const rows = matchStatementWithTransactions([line(1, 500, { type: 'payment' })], [
      tx(1, 500, { type: 'payment', status: 'voided' }), tx(2, 500, { type: 'payment', reversalOfId: 9 }), tx(3, 500, { type: 'payment', method: 'cheque' }), tx(4, 500, { type: 'payment', isDeleted: 1 }),
    ]);
    expect(pairs(rows)).toEqual([[1, [], 'none']]);
    expect(rows[0].suggestion).toBeUndefined();
  });

  it('knows a cheque by its own number, in its column, in the tracking column or in the text', () => {
    const cheques = [tx(1, 500, { source: 'cheque', chequeNumber: '123456', date: '2026-08-01' }), tx(2, 500, { source: 'cheque', chequeNumber: '654321' })];
    for (const more of [{ chequeNumber: '0123456' }, { tracking: '123456' }, { description: 'وصول چک ۱۲۳۴۵۶ شعبه مرکزی' }]) {
      expect(pairs(matchStatementWithTransactions([line(1, 500, more)], cheques))).toEqual([[1, [1], 'tracking']]);
    }
    expect(pairs(matchStatementWithTransactions([line(1, 500, { chequeNumber: '777777' })], cheques))).toEqual([[1, [], 'none']]);
  });

  it('records nothing new when the same file is read twice', () => {
    const lines = [line(1, 500), line(2, 500)];
    const all = [tx(1, 500), tx(2, 500), tx(3, 500)];
    const first = matchStatementWithTransactions(lines, all);
    expect(newMatchedIdsBySource(first).txIds).toEqual([1, 2]);
    const again = matchStatementWithTransactions(lines, all.map(t => ({ ...t, reconciled: t.id === 3 ? 0 : 1 })));
    expect(newMatchedIdsBySource(again)).toEqual({ txIds: [], chequeIds: [] });
  });

  it('gives the same match whatever the order of the lines in the file', () => {
    const lines = [line(1, 500, { date: '2026-09-06', key: 'a' }), line(2, 500, { date: '2026-09-08', key: 'b' }), line(3, 500, { date: '2026-09-07', key: 'c' })];
    const all = [tx(9, 500, { date: '2026-09-07' }), tx(4, 500, { date: '2026-09-09' })];
    const found = (list: StatementRow[]) => matchStatementWithTransactions(list, all).map(r => [r.key, r.matchedTxId]).sort();
    expect(found(lines)).toEqual([['a', null], ['b', 4], ['c', 9]]);
    for (const order of [[2, 1, 0], [1, 0, 2], [2, 0, 1]]) expect(found(order.map((at, i) => ({ ...lines[at], rowNo: i + 1 })))).toEqual(found(lines));
    // one row between two lines a day away on each side
    const between = [line(1, 500, { date: '2026-09-06', key: 'a' }), line(2, 500, { date: '2026-09-08', key: 'b' })];
    const nearest = (list: StatementRow[]) => matchStatementWithTransactions(list, [tx(9, 500, { date: '2026-09-07' })]).find(r => r.matchedTxId)?.key;
    expect([nearest(between), nearest([...between].reverse())]).toEqual(['a', 'a']);
  });

  it('says how many days apart a line and its row are, also when a number tells them', () => {
    expect(matchStatementWithTransactions([line(1, 500, { tracking: '99991' })], [tx(7, 500, { trackingNumber: '99991', date: '2026-08-20' })])[0].dateDiffDays).toBe(17);
  });

  it('matches a file of many lines of one amount in good time', () => {
    const lines = Array.from({ length: 1200 }, (_, i) => line(i + 1, 500, { key: String(i), date: `2026-09-${String(1 + (i % 28)).padStart(2, '0')}` }));
    const all = Array.from({ length: 1200 }, (_, i) => tx(i + 1, 500, { date: `2026-09-${String(1 + (i % 28)).padStart(2, '0')}` }));
    const start = performance.now();
    expect(matchStatementWithTransactions(lines, all).every(r => r.matched.length === 1)).toBe(true);
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it('tells amounts of a foreign account apart by their cents', () => {
    expect(matchStatementWithTransactions([line(1, 100.25)], [tx(1, 100.75)], amountTolerance(false))[0].matchedTxId).toBeNull();
    expect(matchStatementWithTransactions([line(1, 100.25)], [tx(1, 100.25)], amountTolerance(false))[0].matchedTxId).toBe(1);
  });
});

describe('a statement read again after its match was recorded', () => {
  const day = '2026-09-06';
  const recorded = (id: number, amount: number, batch: string, more: Partial<TreasuryTxCandidate> = {}) => tx(id, amount, { reconciled: 1, reconciledBatch: batch, ...more });

  it('knows an accepted suggestion, a line matched with several rows and one two days away', () => {
    const lines = [
      line(1, 500, { tracking: '55551', key: `${day} +500 55551/900/` }), line(2, 700, { key: `${day} +700 /1600/` }), line(3, 40, { key: `${day} +40 /1640/` }),
    ];
    const rows = matchStatementWithTransactions(lines, [
      recorded(1, 500, `${day} +500 55551/900/`, { trackingNumber: '99991' }), tx(2, 500),
      recorded(3, 300, `${day} +700 /1600/`), recorded(4, 400, `${day} +700 /1600/`), tx(5, 700),
      recorded(6, 40, `${day} +40 /1640/`, { date: '2026-09-08' }), tx(7, 40),
    ]);
    expect(pairs(rows)).toEqual([[1, [1], 'recorded'], [2, [3, 4], 'recorded'], [3, [6], 'recorded']]);
    expect(newMatchedIdsBySource(rows)).toEqual({ txIds: [], chequeIds: [] });
  });

  it('knows the line from a file with other columns by its day, side and amount', () => {
    const rows = matchStatementWithTransactions([line(1, 700, { key: `${day} +700 //` }), line(2, 700, { type: 'payment', key: `${day} -700 //` })], [
      recorded(3, 300, `${day} +700 1/1600/`), recorded(4, 400, `${day} +700 1/1600/`), tx(5, 700),
    ]);
    expect(pairs(rows)).toEqual([[1, [3, 4], 'recorded'], [2, [], 'none']]);
  });

  it('never gives a row recorded with one line to another line of the same amount', () => {
    const last = recorded(1, 500, '2026-09-05 +500 /900/', { date: '2026-09-05' });
    const next = [line(1, 500, { key: `${day} +500 /1400/` })];
    expect(pairs(matchStatementWithTransactions(next, [last]))).toEqual([[1, [], 'none']]);
    expect(pairs(matchStatementWithTransactions(next, [last, tx(2, 500, { date: '2026-09-08' })]))).toEqual([[1, [2], 'amount_date']]);
    // it was in the statement before this one, so it is not missing in the bank
    const wide = matchStatementWithTransactions([...next, line(2, 1, { date: '2026-09-04', key: 'x' })], [last]);
    expect(missingInBank(wide, [last]).map(t => t.id)).toEqual([1]);
    expect(missingInBank(matchStatementWithTransactions(next, [last]), [{ ...last, date: day }])).toEqual([]);
  });

  it('never gives a new line the row of an old one that has the same amount and number', () => {
    const old = recorded(1, 500, '2026-08-24 +500 556677/900/x', { date: '2026-08-24', trackingNumber: '556677' });
    const [next] = matchStatementWithTransactions([line(1, 500, { tracking: '556677', key: `${day} +500 556677/1900/x` })], [old]);
    expect([next.matchQuality, next.suggestion]).toEqual(['none', undefined]);
  });

  it('finds the recorded line in a file with other columns by the number, the balance or the text that is left', () => {
    const r1 = recorded(1, 500, `${day} +500 222222/900/b`);
    const found = (keys: string[]) => pairs(matchStatementWithTransactions(keys.map((key, i) => line(i + 1, 500, { key: `${day} +500 ${key}`, tracking: key.split('/')[0] })), [r1])).map(p => p[1]);
    expect(found(['111111//a', '222222//b'])).toEqual([[], [1]]);
    expect(found(['/800/a', '/900/b'])).toEqual([[], [1]]);
    expect(found(['//a', '//b'])).toEqual([[], [1]]);
    // another line of that day and amount, when the recorded one is not in the file
    expect(found(['333333/1400/c'])).toEqual([[]]);
    expect(found(['222222/1400/b'])).toEqual([[]]);
  });

  it('says what is left of a line when one of its rows was voided since', () => {
    const batch = `${day} +500 /900/`;
    const all = [recorded(1, 300, batch), recorded(2, 200, batch, { status: 'voided', reconciled: 0 })];
    const rows = matchStatementWithTransactions([line(1, 500, { key: batch })], all);
    expect(rows[0]).toMatchObject({ matchQuality: 'recorded', rest: 200 });
    expect(compareBalances('500', '300', rows, missingInBank(rows, all))).toEqual({ difference: '200', onlyBank: '200', onlyProgram: '0', rest: '0' });
  });

  it('sends the line of each new match', () => {
    const rows = reconcileStatement([line(1, 500, { key: 'k1' }), line(2, 60, { key: 'k2' })], [tx(1, 300), tx(2, 200, { source: 'cheque' }), tx(3, 60)], new Map([[1, [tx(1, 300), tx(2, 200, { source: 'cheque' })]]]));
    expect(newMatchedLines(rows)).toEqual([{ kind: 'treasury', id: 1, line: 'k1' }, { kind: 'cheque', id: 2, line: 'k1' }, { kind: 'treasury', id: 3, line: 'k2' }]);
  });
});

describe('the match by hand', () => {
  const all = [tx(1, 300), tx(2, 200), tx(3, 500)];

  it('lets one line stand for several rows, and matches the rest without them', () => {
    const rows = reconcileStatement([line(1, 500), line(2, 300)], all, new Map([[1, [all[0], all[1]]]]));
    expect(pairs(rows)).toEqual([[1, [1, 2], 'manual'], [2, [], 'none']]);
    expect(newMatchedIdsBySource(rows)).toEqual({ txIds: [1, 2], chequeIds: [] });
  });

  it('keeps a match that was taken off, taken off', () => {
    const rows = reconcileStatement([line(1, 500)], all, new Map([[1, []]]));
    expect(pairs(rows)).toEqual([[1, [], 'none']]);
    expect(missingInBank(rows, all).map(t => t.id)).toEqual([1, 2, 3]);
  });

  it('counts as recorded only when every picked row is', () => {
    const half = [{ ...all[0], reconciled: 1 }, all[1]];
    const [row] = reconcileStatement([line(1, 500)], all, new Map([[1, half]]));
    expect(row.alreadyReconciled).toBe(false);
    expect(newMatchedIdsBySource([row]).txIds).toEqual([2]);
  });
});

describe('what is only on one side', () => {
  it('lists the rows of the program on the days of the statement that no statement had', () => {
    const all = [tx(1, 500), tx(2, 700), tx(3, 800, { reconciled: 1 }), tx(4, 900, { date: '2026-09-20' }), tx(5, 50, { status: 'voided' }), tx(6, 60, { date: '2026-09-05' })];
    const rows = matchStatementWithTransactions([line(1, 500), line(2, 10, { date: '2026-09-07' })], all);
    expect(missingInBank(rows, all).map(t => t.id)).toEqual([2]);
  });

  it('reads the closing balance of a statement from the first row to the last or the other way round', () => {
    const rows = [line(1, 500, { balance: 1500 }), line(2, 200, { type: 'payment', balance: 1300 }), line(3, 100, { balance: 1400 })];
    expect(statementClosing(rows)).toEqual({ opening: '1000', closing: '1400', addsUp: true });
    expect(statementClosing([...rows].reverse())).toEqual({ opening: '1000', closing: '1400', addsUp: true });
    expect(statementClosing([rows[0], rows[2]])).toMatchObject({ addsUp: false });
    expect(statementClosing([line(1, 500)])).toBeNull();
    expect(statementClosing([line(1, 500, { balance: 1500 }), line(2, 100)])).toEqual({ opening: '1000', closing: '1600', addsUp: true });
  });

  it('explains the difference of the two balances', () => {
    const all = [tx(1, 500), tx(2, 700)];
    const rows = matchStatementWithTransactions([line(1, 500), line(2, 30, { type: 'payment' })], all);
    // the bank: 1000 + 500 - 30; the program: 1010 + 500 + 700
    expect(compareBalances('1470', '2210', rows, missingInBank(rows, all))).toEqual({ difference: '-740', onlyBank: '-30', onlyProgram: '700', rest: '-10' });
  });
});
