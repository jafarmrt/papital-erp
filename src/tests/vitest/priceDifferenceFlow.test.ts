import { describe, expect, it } from 'vitest';
import { replayKardexWac } from '../../services/inventory/kardexReplay';
import type { PriceShareUse } from '../../lib/accounting/priceShare';
import { splitPriceDifference, type PriceFlowRow } from '../../services/inventory/priceDifferenceFlow';

/** a Kardex row; its place in the list is its order */
const row = (type: string, quantity: number, unitPrice: number, more: Partial<PriceFlowRow> = {}): Omit<PriceFlowRow, 'id'> => ({
  type, quantity, unitPrice, documentType: null, documentRef: null, reversalOfId: null, isDeleted: 0, use: 'sale', ...more,
});
const ledger = (...rows: Omit<PriceFlowRow, 'id'>[]): PriceFlowRow[] => rows.map((r, i) => ({ ...r, id: i + 1 }));
const split = (rows: PriceFlowRow[], receipt: number, difference: number) => {
  const { stock, used, balance } = splitPriceDifference(rows, receipt, difference);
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
    const rows = splitPriceDifference(ledger(row('in', 10, 100), row('out', 5, 100), row('in', 2, 100, { bringsBack: [2] }), row('out', 1, 100, { use: 'waste' })), 1, 1000).rows;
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

  it('says what one unit of a sold-out item carried', () => {
    const carried = (...rows: Omit<PriceFlowRow, 'id'>[]) => splitPriceDifference(ledger(...rows), 1, 1000).perUnit.toNumber();
    expect(carried(row('in', 10, 100), row('out', 10, 100))).toBe(100);
    expect(carried(row('in', 10, 100), row('in', 10, 300), row('out', 20, 200))).toBe(50);
    expect(carried(row('in', 10, 100), row('out', 10, 100), row('in', 5, 700), row('out', 5, 700))).toBe(0);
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
    expect(split(rows, 1, -100).stock).toBe(-30);
    // every row takes whole rials, and what the rounding leaves stays with the stock or goes to the largest row
    const shares = (all: PriceFlowRow[], difference: number) => splitPriceDifference(all, 1, difference).rows.map(r => r.share.toNumber());
    expect(shares(rows, 100)).toEqual([14, 14, 14, 14, 14]);
    expect(shares(ledger(row('in', 3, 10), row('out', 1, 10), row('out', 1, 10), row('out', 1, 10)), 100)).toEqual([34, 33, 33]);
  });
});

describe('a value row of the Kardex', () => {
  it('changes the value of the stock and none of its quantity', () => {
    const rows = ledger(row('in', 10, 1_000_000), row('out', 2, 1_000_000), row('value', 0, 0, { totalPrice: 72_000_000 }), row('in', 8, 2_000_000));
    expect(replayKardexWac(rows.slice(0, 3), 0)).toMatchObject({ firstNegativeRowId: null });
    expect([replayKardexWac(rows.slice(0, 3), 0).balance.toNumber(), replayKardexWac(rows.slice(0, 3), 0).wac.toNumber()]).toEqual([8, 10_000_000]);
    expect(replayKardexWac(rows, 0).wac.toNumber()).toBe(6_000_000);
    expect(replayKardexWac(rows.map(r => (r.type === 'value' ? { ...r, isDeleted: 1 } : r)), 0).wac.toNumber()).toBe(1_500_000);
  });
});
