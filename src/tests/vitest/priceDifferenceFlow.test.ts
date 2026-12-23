import { describe, expect, it } from 'vitest';
import { replayKardexWac } from '../../services/inventory/kardexReplay';
import type { PriceShareUse } from '../../lib/accounting/priceShare';
import { fin } from '../../lib/financialDecimal';
import { splitPriceDifference, type PriceFlowRow } from '../../services/inventory/priceDifferenceFlow';

/** a Kardex row; its place in the list is its order */
const row = (type: string, quantity: number, unitPrice: number, more: Partial<PriceFlowRow> = {}): Omit<PriceFlowRow, 'id'> => ({
  type, quantity, unitPrice, documentType: null, documentRef: null, reversalOfId: null, isDeleted: 0, use: 'sale', ...more,
});
const ledger = (...rows: Omit<PriceFlowRow, 'id'>[]): PriceFlowRow[] => rows.map((r, i) => ({ ...r, id: i + 1 }));
/** the receipt row costs `difference` more than it was recorded with */
const plan = (rows: PriceFlowRow[], receipt: number, difference: number) => {
  const own = rows.find(r => r.id === receipt);
  const before = fin(own?.quantity ?? 0).multiply(own?.unitPrice ?? 0);
  return splitPriceDifference(rows, { rowId: receipt, before, after: before.add(difference), difference });
};
const split = (rows: PriceFlowRow[], receipt: number, difference: number) => {
  const { stock, used, balance } = plan(rows, receipt, difference);
  const parts = Object.fromEntries([...used].map(([use, share]): [PriceShareUse, number] => [use, share.toNumber()]));
  expect([...used.values()].reduce((sum, share) => sum + share.toNumber(), stock.toNumber())).toBe(difference);
  return { stock: stock.toNumber(), balance: balance.toNumber(), ...parts };
};

describe('where the difference of a corrected purchase price belongs', () => {
  it('follows the goods: the stock keeps its share and the sold goods take theirs', () => {
    expect(split(ledger(row('in', 10, 1_000_000), row('out', 2, 1_000_000)), 1, 90_000_000)).toEqual({ stock: 72_000_000, balance: 8, sale: 18_000_000 });
    expect(split(ledger(row('in', 10, 10_000_000), row('out', 2, 10_000_000)), 1, -90_000_000)).toEqual({ stock: -72_000_000, balance: 8, sale: -18_000_000 });
    // goods that were there before share the average with the received ones
    expect(split(ledger(row('in', 10, 500), row('in', 10, 1000), row('out', 5, 750, { use: 'project:7' }), row('out', 5, 750, { use: 'waste' })), 2, 4000))
      .toEqual({ stock: 2000, balance: 10, 'project:7': 1000, waste: 1000 });
  });

  it('leaves the later receipts alone and gives everything to the use when the stock is empty', () => {
    expect(split(ledger(row('in', 10, 100), row('out', 4, 100), row('in', 14, 300), row('out', 10, 240)), 1, 1000)).toEqual({ stock: 300, balance: 10, sale: 700 });
    expect(split(ledger(row('in', 3, 100), row('out', 1, 100), row('out', 2, 100, { use: 'consumption' }), row('in', 5, 900)), 1, 100)).toEqual({ stock: 0, balance: 5, sale: 33, consumption: 67 });
  });

  it('takes the share back with the goods that come back', () => {
    const voidedSale = ledger(row('in', 10, 100), row('out', 4, 100, { isDeleted: 1 }), row('in', 4, 100, { reversalOfId: 2 }), row('out', 1, 100));
    expect(split(voidedSale, 1, 1000)).toEqual({ stock: 900, balance: 9, sale: 100 });
    // a return of an invoice brings the share of that invoice, whatever the average is now
    const returned = ledger(row('in', 10, 100), row('out', 5, 100), row('in', 95, 100), row('in', 2, 100, { bringsBack: [2] }), row('in', 3, 100, { bringsBack: [2] }));
    expect(split(returned, 1, 1000)).toEqual({ stock: 1000, balance: 105 });
    expect(split(ledger(row('in', 10, 100), row('out', 6, 100, { use: 'project:3' }), row('in', 2, 100, { bringsBack: [2] })), 1, 1000)).toEqual({ stock: 600, balance: 6, 'project:3': 400 });
    // a return that names no invoice comes back at the average of its day
    expect(split(ledger(row('in', 10, 100), row('out', 5, 100), row('in', 5, 100, { bringsBack: 'average' })), 1, 1000)).toEqual({ stock: 1000, balance: 10 });
  });

  it('gives the share back to the invoice when a return of it is undone, and says what each row carries', () => {
    const undone = ledger(row('in', 10, 100), row('out', 5, 100), row('in', 2, 100, { bringsBack: [2], isDeleted: 1 }), row('out', 2, 100, { reversalOfId: 3 }));
    expect(split(undone, 1, 1000)).toEqual({ stock: 500, balance: 5, sale: 500 });
    const atAverage = ledger(row('in', 10, 100), row('out', 5, 100), row('in', 5, 100, { bringsBack: 'average', isDeleted: 1 }), row('out', 5, 100, { reversalOfId: 3 }));
    expect(split(atAverage, 1, 1000)).toEqual({ stock: 500, balance: 5, sale: 500 });
    const rows = plan(ledger(row('in', 10, 100), row('out', 5, 100), row('in', 2, 100, { bringsBack: [2] }), row('out', 1, 100, { use: 'waste' })), 1, 1000).rows;
    expect(rows.map(r => [r.rowId, r.incoming, r.use, r.quantity.toNumber(), r.share.toNumber()]))
      .toEqual([[2, false, 'sale', 5, 500], [4, false, 'waste', 1, 100], [3, true, 'sale', 2, 200]]);
  });

  it('moves nothing with a transfer, an earlier correction or an undone correction of stock', () => {
    const moved = ledger(
      row('in', 10, 100), row('transfer_out', 10, 100, { documentType: 'transfer' }), row('transfer_in', 10, 100, { documentType: 'transfer' }),
      row('value', 0, 0, { totalPrice: 500 }), row('out', 5, 150),
    );
    expect(split(moved, 1, 1000)).toEqual({ stock: 500, balance: 5, sale: 500 });
    expect(split(ledger(row('in', 10, 100, { isDeleted: 1 }), row('in', 10, 50), row('out', 10, 100, { reversalOfId: 1 })), 2, 1000)).toEqual({ stock: 1000, balance: 10 });
  });

  it('gives goods that came in at the average cost their share too', () => {
    // two found at a count and one donated, both at the average of a price that was too low
    expect(split(ledger(row('in', 10, 100), row('in', 2, 100, { use: 'count', bringsBack: 'average' }), row('in', 3, 100, { use: 'donated', bringsBack: 'average' })), 1, 1000))
      .toEqual({ stock: 1500, balance: 15, count: -200, donated: -300 });
    // a count that brought a cost of its own does not follow the receipt
    expect(split(ledger(row('in', 10, 100), row('in', 10, 40, { use: 'count', bringsBack: 'average' }), row('out', 10, 70)), 1, 1000)).toEqual({ stock: 500, balance: 10, sale: 500 });
    // the goods were sold out: what comes in at the last average carries what one unit of it carried
    expect(split(ledger(row('in', 10, 100), row('out', 10, 100), row('in', 4, 100, { bringsBack: 'average' })), 1, 1000)).toEqual({ stock: 400, balance: 4, sale: 600 });
  });

  it('takes the value from goods that came in at the average cost when nothing stands behind that any more', () => {
    // 5 found and priced at 80,000, then 5 at that average: without the price of the first ones none of them has a cost
    const rows = ledger(row('in', 5, 0, { use: 'count', bringsBack: 'average', cost: fin(400_000) }), row('value', 0, 0, { totalPrice: 400_000 }), row('in', 5, 80_000, { use: 'donated', bringsBack: 'average' }));
    const { stock, used, worthless } = splitPriceDifference(rows, { rowId: 1, before: fin(400_000), after: null, difference: -400_000 });
    expect([stock.toNumber(), used.get('donated')?.toNumber(), worthless]).toEqual([-800_000, 400_000, true]);
  });

  it('says how far the average cost of a sold-out item moves', () => {
    const moved = (...rows: Omit<PriceFlowRow, 'id'>[]) => plan(ledger(...rows), 1, 1000).average.toNumber();
    expect(moved(row('in', 10, 100), row('out', 10, 100))).toBe(100);
    expect(moved(row('in', 10, 100), row('in', 10, 300), row('out', 20, 200))).toBe(50);
    expect(moved(row('in', 10, 100), row('out', 10, 100), row('in', 5, 700), row('out', 5, 700))).toBe(0);
  });

  it('goes back the same way with the next correction, also where a void left the stock no negative value', () => {
    // 4 received for too much, sold, returned and sold again; the undone return would have taken more than the stock was worth
    const rows = ledger(
      row('in', 4, 10_000), row('out', 3, 10_000), row('in', 9, 1000), row('in', 3, 10_000, { bringsBack: [2], isDeleted: 1 }), row('out', 9, 3769.2308), row('out', 3, 10_000, { reversalOfId: 4 }),
    );
    expect(split(rows, 1, -36_000)).toEqual({ stock: -2769, balance: 1, sale: -51_923, count: 18_692 });
    const first = splitPriceDifference(rows, { rowId: 1, before: fin(40_000), after: fin(4000), difference: -36_000 });
    expect(first.average.toNumber()).toBeCloseTo(1000 - 3769.2308, 3);
    const corrected = [...rows.map(r => (r.id === 1 ? { ...r, cost: fin(4000) } : r)), { ...row('value', 0, 0, { totalPrice: -2769 }), id: 7 }];
    const back = splitPriceDifference(corrected, { rowId: 1, before: fin(4000), after: fin(40_000), difference: 36_000 });
    expect([back.stock.toNumber(), back.used.get('sale')?.toNumber(), back.used.get('count')?.toNumber()]).toEqual([2769, 51_923, -18_692]);
  });

  it('takes every other receipt at the cost its corrections gave it', () => {
    // 5 bought at 10,000 and 5 free ones at the same average, 4 sold; the bought ones were corrected to 1,000
    const rows = ledger(row('in', 5, 10_000, { cost: fin(5000) }), row('in', 5, 10_000, { use: 'donated', cost: null }), row('out', 4, 10_000));
    const { stock, used, average } = splitPriceDifference(rows, { rowId: 2, before: null, after: fin(10_000), difference: 5000 });
    expect([stock.toNumber(), Object.fromEntries([...used].map(([use, share]) => [use, share.toNumber()])), average.toNumber()]).toEqual([3000, { sale: 2000 }, 500]);
  });

  it('puts a line that is free again back at the average of its day, and its row at what the income was credited with', () => {
    const rows = ledger(row('in', 5, 10_000), row('in', 5, 10_000, { use: 'donated', cost: fin(10_000) }), row('out', 4, 6000));
    const { stock, used, rows: shares } = splitPriceDifference(rows, { rowId: 2, before: fin(10_000), after: null, difference: 40_000 });
    expect([stock.toNumber(), used.get('sale')?.toNumber(), used.get('donated') ?? null]).toEqual([24_000, 16_000, null]);
    // the bought ones cost 4,000 less by now, so the free ones entered for less than the income says
    const cheaper = [{ ...rows[0], cost: fin(30_000) }, rows[1], rows[2]];
    const again = splitPriceDifference(cheaper, { rowId: 2, before: fin(10_000), after: null, difference: 40_000 });
    expect([again.stock.toNumber(), again.used.get('sale')?.toNumber(), again.used.get('donated')?.toNumber()]).toEqual([12_000, 8000, 20_000]);
    expect(again.rows.filter(r => r.incoming).map(r => [r.rowId, r.use, r.share.toNumber()])).toEqual([[2, 'donated', -20_000]]);
    expect(shares.some(r => r.incoming)).toBe(false);
  });

  it('says the right average when hardly anything is left', () => {
    const { stock, used, average } = plan(ledger(row('in', 10, 5000), row('out', 9.9999, 5000)), 1, -40_000);
    expect([stock.toNumber(), used.get('sale')?.toNumber(), average.toNumber()]).toEqual([0, -40_000, -4000]);
    // half a unit: its own whole rial, and what the rounding leaves goes to the largest row
    const half = plan(ledger(row('in', 2, 10), row('out', 0.5, 10), row('out', 0.5, 10), row('out', 0.5, 10)), 1, 101);
    expect([half.stock.toNumber(), half.rows.map(r => r.share.toNumber())]).toEqual([25, [26, 25, 25]]);
  });

  it('keeps the average right after thousands of small movements', () => {
    // every row rounds half a rial the same way: 1,500 rials that one unit in stock would not carry
    const rows = ledger(row('in', 3001, 5000), ...Array.from({ length: 3000 }, () => row('out', 1, 5000)));
    const difference = -3999.5 * 3001;
    const { stock, rows: shares, balance } = plan(rows, 1, difference);
    expect([balance.toNumber(), stock.toNumber()]).toEqual([1, -4000]);
    expect(shares.reduce((sum, r) => sum + r.share.toNumber(), stock.toNumber())).toBe(difference);
    expect(shares.filter(r => r.share.subtract(-3999.5).abs().greaterThan(1.5))).toEqual([]);
  });

  it('adds no value for goods that once entered without one', () => {
    // 5 at 100, then 5 that came in at no cost: the average stayed and the books never got their value
    const rows = ledger(row('in', 5, 100), row('in', 5, 0));
    const { stock, used, average } = splitPriceDifference(rows, { rowId: 2, before: null, after: fin(1500), difference: 1500 });
    expect([stock.toNumber(), used.get('count')?.toNumber(), average.toNumber()]).toEqual([1000, 500, 100]);
  });

  it('gives the share of goods that nobody took to the stock differences', () => {
    // the voided receipt leaves no goods behind
    expect(split(ledger(row('in', 10, 100, { isDeleted: 1 }), row('in', 5, 50), row('out', 5, 83.3333), row('out', 10, 100, { reversalOfId: 1 })), 2, 900)).toEqual({ stock: 0, balance: 0, sale: 300, count: 600 });
    // sold before they were received: only the goods that were left have a share in the stock
    expect(split(ledger(row('out', 4, 100), row('in', 10, 100)), 2, 1000)).toEqual({ stock: 600, balance: 6, count: 400 });
  });

  it('adds up to the last rial', () => {
    const uses: PriceShareUse[] = ['sale', 'consumption', 'waste', 'count', 'project:1'];
    const rows = ledger(row('in', 7, 10), ...uses.map(use => row('out', 1, 10, { use })));
    expect(split(rows, 1, 100).stock).toBe(30);
    expect(split(rows, 1, 1)).toMatchObject({ balance: 2 });
    expect(split(rows, 1, -60).stock).toBe(-15);
    // every row takes whole rials, and what the rounding leaves stays with the stock or goes to the largest row
    const shares = (all: PriceFlowRow[], difference: number) => plan(all, 1, difference).rows.map(r => r.share.toNumber());
    expect(shares(rows, 100)).toEqual([14, 14, 14, 14, 14]);
    expect(shares(ledger(row('in', 3, 10), row('out', 1, 10), row('out', 1, 10), row('out', 1, 10)), 100)).toEqual([34, 33, 33]);
  });

  it('leaves the goods of a project that all came back worth nothing there, whatever the rounding leaves', () => {
    const use: PriceShareUse = 'project:1';
    // three units allocated and released, then allocated again one by one: 2,000 is 666.67 for each
    const released = ledger(row('in', 3, 100), row('out', 3, 100, { use }), row('in', 3, 100, { use, bringsBack: [2] }), ...[1, 2, 3].map(() => row('out', 1, 100, { use })));
    const ofRow = (all: PriceFlowRow[], difference: number, id: number) => plan(all, 1, difference).rows.filter(r => r.rowId === id).map(r => r.share.toNumber()).join();
    expect([2, 3, 4, 5, 6].map(id => ofRow(released, 2000, id))).toEqual(['2000', '2000', '666', '667', '667']);
    // released in three parts: the parts are worth the whole
    const inParts = ledger(row('in', 3, 100), row('out', 3, 100, { use }), ...[1, 2, 3].map(() => row('in', 1, 100, { use, bringsBack: [2] })));
    expect([2, 3, 4, 5].map(id => ofRow(inParts, 200, id))).toEqual(['200', '67', '66', '67']);
    // the sevenths of half a rial add up to a hair less than half
    const sevenths = ledger(row('in', 7, 100), row('out', 7, 100, { use }), ...Array.from({ length: 7 }, () => row('in', 1, 100, { use, bringsBack: [2] })));
    const all = plan(sevenths, 1, 10.5).rows;
    expect([all.filter(r => !r.incoming), all.filter(r => r.incoming)].map(rows => rows.reduce((sum, r) => sum + r.share.toNumber(), 0))).toEqual([11, 11]);
    // less than a unit in stock and all of it back: the part of a rial stays with the stock
    const little = plan(ledger(row('in', 0.7, 1_000_000), row('out', 0.7, 1_000_000, { use }), row('in', 0.7, 1_000_000, { use, bringsBack: [2] })), 1, 0.7);
    expect([little.stock.toNumber(), ...little.rows.map(r => r.share.toNumber())]).toEqual([0.7, 1, 1]);
  });
});

describe('what a voided receipt leaves behind', () => {
  /** goods found without a cost, receipts beside them, and each receipt voided from the last on; 7 stands for «no cost» */
  const left = (found: number, ...receipts: Array<[number, number]>) => {
    const ins = receipts.map(([quantity, unitPrice]) => row('in', quantity, unitPrice, { isDeleted: 1 }));
    const outs = receipts.map(([quantity, unitPrice], i) => row('out', quantity, unitPrice, { reversalOfId: i + 2 })).reverse();
    return replayKardexWac(ledger(row('in', found, 0), ...ins, ...outs), 7).wac.toNumber();
  };

  it('is nothing for goods without a cost, a few rials of rounding above or below zero', () => {
    // 11 at 5,455.0909 are a rial less than the receipt; with bulk goods each step rounds the average again
    expect(left(5, [6, 10_001])).toBe(7);
    expect(left(20_000, [19_161, 75_472], [18_725, 6575])).toBe(7);
    expect(left(50_000, [19_677, 3057], [35_743, 29_335])).toBe(7);
  });

  it('keeps the cost of goods that have one, and the average rather than a value below zero', () => {
    const cheap = ledger(row('in', 1000, 1), row('in', 6, 10_001, { isDeleted: 1 }), row('out', 6, 10_001, { reversalOfId: 2 }));
    expect(replayKardexWac(cheap, 7).wac.toNumber()).toBeCloseTo(1, 3);
    // 11 at 525 less the 10,000 of the receipt
    expect(replayKardexWac(ledger(row('in', 10, 1000, { isDeleted: 1 }), row('in', 10, 50), row('out', 9, 525), row('out', 10, 1000, { reversalOfId: 1 })), 7).wac.toNumber()).toBe(525);
  });
});

describe('a value row of the Kardex', () => {
  it('changes the value of the stock and none of its quantity', () => {
    const rows = ledger(row('in', 10, 1_000_000), row('out', 2, 1_000_000), row('value', 0, 0, { totalPrice: 72_000_000 }), row('in', 8, 2_000_000));
    expect(replayKardexWac(rows.slice(0, 3), 0)).toMatchObject({ firstNegativeRowId: null });
    expect([replayKardexWac(rows.slice(0, 3), 0).balance.toNumber(), replayKardexWac(rows.slice(0, 3), 0).wac.toNumber()]).toEqual([8, 10_000_000]);
    expect(replayKardexWac(rows, 0).wac.toNumber()).toBe(6_000_000);
    expect(replayKardexWac(rows.map(r => (r.type === 'value' ? { ...r, isDeleted: 1 } : r)), 0).wac.toNumber()).toBe(1_500_000);
    // with less than one unit left the row says the average itself
    expect(replayKardexWac(ledger(row('in', 1, 5000), row('out', 0.9999, 5000), row('value', 0, 1000, { totalPrice: 0 })), 0).wac.toNumber()).toBe(1000);
  });
});
