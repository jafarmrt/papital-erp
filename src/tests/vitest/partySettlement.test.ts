import { describe, expect, it } from 'vitest';
import { openPartyBalance, planOwnMove, planPartyMove, settledBalanceCorrection, settledPartyBalances, type PartyForeignRow, type PartyMove } from '../../lib/accounting/partySettlement';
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

describe('the rials settled balances left', () => {
  const left = (rows: PartyForeignRow[]) => {
    const settled = settledPartyBalances(rows);
    const voucher = settledBalanceCorrection(settled);
    return [settled.rial.toNumber(), ...(voucher ? [voucher.units.toNumber(), voucher.highRate.toNumber(), voucher.lowRate.toNumber(), voucher.rial.toNumber()] : [])];
  };
  /** the voucher of the health list: the units on both sides in one voucher */
  const pair = (units: number, debitRate: number, creditRate: number) => {
    const debit = row(units, debitRate);
    return [debit, { ...row(-units, creditRate), voucherId: debit.voucherId, voucherNumber: debit.voucherNumber }];
  };

  it('are what the settled rows were worth, with the units and the two rates of the voucher that corrects them', () => {
    expect(left([row(100, 500), row(-100, 600)])).toEqual([-10_000, 100, 600, 500, 10_000]);
    expect(left([row(-200, 500), row(200, 530), row(-40, 700)])).toEqual([6_000, 200, 530, 500, 6_000]);
    // two settlements: a credit of 10,000 and one of 4,000; then one the other way
    expect(left([row(100, 500), row(-100, 600), row(50, 500), row(-50, 580)])).toEqual([-14_000, 150, 593.3333, 500, 14_000]);
    expect(left([row(100, 500), row(-100, 600), row(50, 580), row(-50, 500)])).toEqual([-6_000, 100, 560, 500, 6_000]);
  });

  it('are nothing for an open balance or one settled at its own rials, and unknown for a row without a rate', () => {
    expect(left([])).toEqual([0]);
    expect(left([row(100, 500), row(100, 600), row(-50, 550)])).toEqual([0]);
    expect(left([row(100, 500), row(100, 600), row(-200, 550)])).toEqual([0]);
    const unrated = [row(100, 1), row(-100, 600)];
    expect(settledPartyBalances(unrated)).toMatchObject({ unrated: true });
    expect(left(unrated)).toEqual([0]);
    // a later settlement whose rows all have a rate still counts
    expect(left([...unrated, row(10, 500), row(-10, 600)])).toEqual([-1_000, 10, 600, 500, 1_000]);
  });

  it('of a single cent have no second rate, so no voucher', () => {
    expect(settledBalanceCorrection(settledPartyBalances([row(-0.01, 600_000)]))).toBeNull();
    expect(settledBalanceCorrection(settledPartyBalances([row(0.01, 600_000)]))).toBeNull();
  });

  it('do not count a voucher and its reversal', () => {
    const receipt = row(-100, 600);
    expect(left([row(100, 500), receipt, row(100, 600, { referenceId: receipt.voucherId, referenceNumber: `REV-V${receipt.voucherNumber}` })])).toEqual([0]);
  });

  it('go with that voucher, in one or more parts, and an open balance keeps its own rials', () => {
    const old = [row(100, 500), row(-100, 600)];
    expect(left([...old, ...pair(100, 600, 500)])).toEqual([0]);
    const open = [...old, row(30, 700)];
    expect(left([...open, ...pair(100, 540, 500)])).toEqual([-6_000, 100, 560, 500, 6_000]);
    expect(left([...open, ...pair(100, 600, 500)])).toEqual([0]);
    expect(balance([...open, ...pair(100, 600, 500)])).toEqual([30, 21_000, true]);
    // beyond what was left, or with nothing left, such a voucher is a new value of the open balance
    expect(balance([...open, ...pair(100, 610, 500)])).toEqual([30, 22_000, true]);
    expect(balance([row(100, 500), ...pair(100, 600, 500)])).toEqual([100, 60_000, true]);
    expect(balance([row(100, 500), ...pair(100, 600, 1)])).toEqual([100, 109_900, false]);
  });
});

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

  it('reads the voucher\'s opposite rows as they are rounded, so its rials balance', () => {
    // an advance of 5 at 500,000; an invoice of 47.21 at 612,345 with a discount of 1.27: 48.48 of sales, 1.27 of discount
    const sales = Math.round(48.48 * 612_345) - Math.round(1.27 * 612_345);
    const result = planPartyMove(openPartyBalance([row(-5, 500_000)]), { side: 'debit', amount: 47.21, rate: 612_345, oppositeRial: sales });
    const party = result.parts.reduce((sum, p) => sum + p.rial.toNumber(), 0);
    expect(party - result.exchange.toNumber()).toBe(sales);
    expect(result.exchange.toNumber()).toBe(5 * 500_000 + Math.round(42.21 * 612_345) - sales);
  });

  it('keeps a difference of rounding in the open balance and never makes an exchange row of it', () => {
    const opposite = (amount: number, off: number) => Math.round(amount * 612_345) + off;
    for (const off of [-3, -1, 1, 3]) {
      const part = planPartyMove(openPartyBalance([row(-50, 612_345)]), { side: 'debit', amount: 20, rate: 612_345, oppositeRial: opposite(20, off) });
      expect([part.exchange.toNumber(), part.parts[0].rial.toNumber()]).toEqual([0, opposite(20, off)]);
      const beyond = planPartyMove(openPartyBalance([row(-50, 612_345)]), { side: 'debit', amount: 60, rate: 612_345, oppositeRial: opposite(60, off) });
      expect([beyond.exchange.toNumber(), beyond.parts.length, beyond.parts[0].rial.toNumber()]).toEqual([0, 2, opposite(50, 0)]);
      expect(beyond.parts[0].rial.add(beyond.parts[1].rial).toNumber()).toBe(opposite(60, off));
    }
    // more than rounding is a difference, and a move that closes the balance leaves exactly its rials
    expect(plan([row(-50, 612_345)], { side: 'debit', amount: 20, rate: 612_345, oppositeRial: opposite(20, 4) }).exchange).toBe(-4);
    const closing = planPartyMove(openPartyBalance([row(-50, 612_345)]), { side: 'debit', amount: 50, rate: 612_345, oppositeRial: opposite(50, 1) });
    expect([closing.exchange.toNumber(), closing.parts[0].rial.toNumber()]).toEqual([-1, opposite(50, 0)]);
  });

  it('takes the rounding of a document that settles nothing in its own row, and hides no other difference', () => {
    const own = (amount: number, off: number) => planOwnMove({ side: 'debit', amount, rate: 612_345, oppositeRial: Math.round(amount * 612_345) + off });
    for (const off of [-2, 1, 3]) expect([own(21.97, off).parts[0].rial.toNumber(), own(21.97, off).exchange.toNumber()]).toEqual([Math.round(21.97 * 612_345) + off, 0]);
    // no rate of four decimals hits every rial of 40,000 units, so the odd rial is a row of its own
    const large = own(40_000, 1);
    expect(large.parts[0].rial.toNumber() - large.exchange.toNumber()).toBe(40_000 * 612_345 + 1);
    // 4 rials are no rounding: the plan names them, and a document that settles nothing leaves its rows to the voucher's own check
    expect([own(21.97, 4).parts[0].exchangeRate.toNumber(), own(21.97, 4).exchange.toNumber(), own(21.97, 4).settles]).toEqual([612_345, -4, false]);
  });
});
