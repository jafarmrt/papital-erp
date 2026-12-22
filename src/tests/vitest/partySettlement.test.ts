import { describe, expect, it } from 'vitest';
import { openPartyBalance, planPartyMove, type PartyForeignRow, type PartyMove } from '../../lib/accounting/partySettlement';
import { fin } from '../../lib/financialDecimal';

// v12: the exchange difference of a customer's or supplier's foreign balance (src/lib/accounting/partySettlement.ts)
let voucher = 0;
const row = (net: number | string, rate: number | string | null, extra: Partial<PartyForeignRow> = {}): PartyForeignRow => {
  voucher++;
  const amount = fin(net);
  return {
    voucherId: voucher, voucherNumber: voucher, referenceId: null, referenceNumber: null,
    debit: amount.isNegative() ? 0 : amount, credit: amount.isNegative() ? amount.negate() : 0, exchangeRate: rate, ...extra,
  };
};
const balance = (rows: PartyForeignRow[]) => {
  const open = openPartyBalance(rows);
  return [open.foreign.toNumber(), open.rial.toNumber(), open.rated];
};
const plan = (rows: PartyForeignRow[], move: PartyMove) => {
  const result = planPartyMove(openPartyBalance(rows), move);
  return { parts: result.parts.map(p => [p.amount.toNumber(), p.exchangeRate.toNumber()]), exchange: result.exchange.toNumber() };
};

describe('the open balance', () => {
  it('adds each row at its own rate', () => {
    expect(balance([row(100, 500), row(100, 600), row(-50, 550)])).toEqual([150, 82_500, true]);
  });

  it('starts again when the balance comes to zero, so old rials do not enter the next average', () => {
    expect(balance([row(100, 500), row(-100, 600), row(40, 700)])).toEqual([40, 28_000, true]);
    expect(balance([row(100, 500), row('-99.995', 600)])).toEqual([0, 0, true]);
  });

  it('leaves out a voucher and its reversal, wherever a settlement stands between them', () => {
    const invoice = row(100, 500);
    const receipt = row(-100, 500);
    const next = row(100, 900);
    const reversal = row(100, 500, { referenceId: receipt.voucherId, referenceNumber: `REV-V${receipt.voucherNumber}` });
    expect(balance([invoice, receipt, next, reversal])).toEqual([200, 140_000, true]);
    // a voucher that only names another one (a correction) is no reversal of it
    const correction = row(10, 500, { referenceId: invoice.voucherId, referenceNumber: `CORR-V${invoice.voucherNumber}` });
    expect(balance([invoice, correction])).toEqual([110, 55_000, true]);
  });

  it('knows a row stored without a rate', () => {
    expect(balance([row(100, 500), row(100, 1)])).toEqual([200, 50_100, false]);
    expect(balance([row(100, null)])).toEqual([100, 100, false]);
    expect(balance([row(100, 1), row(-100, 500), row(10, 500)])).toEqual([10, 5000, true]);
  });
});

describe('the rows of a move', () => {
  it('settles the whole balance at exactly its rials, whatever the average is', () => {
    const rows = [row('33.33', 612_345), row('66.67', 598_761)];
    const result = planPartyMove(openPartyBalance(rows), { side: 'credit', amount: 100, rate: 650_000 });
    expect(result.parts).toHaveLength(1);
    expect(result.parts[0].rial.toString()).toBe(openPartyBalance(rows).rial.toString());
    expect(result.exchange.toString()).toBe(fin(65_000_000).subtract(openPartyBalance(rows).rial).toString());
  });

  it('settles a part at the average rate and puts the rest beyond the balance at its own rate', () => {
    const rows = [row(100, 500), row(100, 600)];
    expect(plan(rows, { side: 'credit', amount: 80, rate: 450 })).toEqual({ parts: [[80, 550]], exchange: -8000 });
    expect(plan(rows, { side: 'credit', amount: 250, rate: 450 })).toEqual({ parts: [[200, 550], [50, 450]], exchange: -20_000 });
  });

  it('gains and loses on the supplier\'s side the other way round', () => {
    expect(plan([row(-100, 600)], { side: 'debit', amount: 100, rate: 700 })).toEqual({ parts: [[100, 600]], exchange: -10_000 });
    expect(plan([row(-100, 600)], { side: 'debit', amount: 100, rate: 500 })).toEqual({ parts: [[100, 600]], exchange: 10_000 });
  });

  it('measures the difference against the rials of the opposite rows when they are given', () => {
    expect(plan([row(100, 500)], { side: 'credit', amount: 100, rate: 520, oppositeRial: 51_000 })).toEqual({ parts: [[100, 500]], exchange: 1000 });
    expect(plan([], { side: 'credit', amount: 100, rate: 520, oppositeRial: 52_000 })).toEqual({ parts: [[100, 520]], exchange: 0 });
  });

  it('keeps the move\'s own rate when it settles nothing or the balance has no average', () => {
    const own = { parts: [[50, 450]], exchange: 0 };
    expect(plan([], { side: 'credit', amount: 50, rate: 450 })).toEqual(own);
    expect(plan([row(-100, 500)], { side: 'credit', amount: 50, rate: 450 })).toEqual(own);
    expect(plan([row(100, 1)], { side: 'credit', amount: 50, rate: 450 })).toEqual(own);
    expect(plan([row(100, 500), row(-90, 900)], { side: 'credit', amount: 50, rate: 450 })).toEqual(own);
  });

  it('a return keeps the sale\'s rate, unless it closes the balance or would leave rials of the wrong sign', () => {
    const rows = [row(100, 500), row(100, 600)];
    expect(plan(rows, { side: 'credit', amount: 100, rate: 600, keepsRate: true })).toEqual({ parts: [[100, 600]], exchange: 0 });
    expect(plan([...rows, row(-100, 550)], { side: 'credit', amount: 100, rate: 600, keepsRate: true })).toEqual({ parts: [[100, 550]], exchange: 5000 });
    expect(plan([row(100, 100), row(100, 900), row(-90, 500)], { side: 'credit', amount: 100, rate: 900, keepsRate: true })).toEqual({ parts: [[100, 500]], exchange: 40_000 });
  });
});
