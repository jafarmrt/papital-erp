import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';

/**
 * v12: how much of what a receipt brought in is still among the goods in stock, for goods that go back to their supplier. The
 * stock of an item is one mix at one average cost, so whatever leaves takes of every receipt what its part in the mix is, and
 * goods that come back bring that part back. Goods that go back to their supplier are the receipt's own while it has any.
 *
 * Example: 100 units at 3,000,000 and 100 at 7,000,000, then 99 sold: 50.5 of each are left.
 */

/** Goods an outgoing row took that came back with an incoming one: `quantity` of the `taken` */
export interface GoodsBack { from: number; quantity: FinancialDecimal; taken: FinancialDecimal }

const smaller = (a: FinancialDecimal, b: FinancialDecimal) => (a.lessThan(b) ? a : b);

export class ReceiptGoodsHeld {
  private readonly held = new Map<number, FinancialDecimal>();
  /** by Kardex row: what it took of each receipt row, or brought in or back */
  private readonly moved = new Map<number, Map<number, FinancialDecimal>>();

  /** `receiptRows`: the Kardex rows whose goods are followed */
  constructor(private readonly receiptRows: ReadonlySet<number>) {}

  /** What is in stock of the goods of these rows */
  of(rowIds: readonly number[], balance: FinancialDecimal): FinancialDecimal {
    const own = rowIds.reduce((sum, id) => sum.add(this.held.get(id) ?? 0), fin(0));
    return smaller(own, balance.isPositive() ? balance : fin(0));
  }

  enter(rowId: number, quantity: FinancialDecimal, back: readonly GoodsBack[]): void {
    const brought = new Map<number, FinancialDecimal>();
    if (this.receiptRows.has(rowId)) brought.set(rowId, quantity);
    for (const { from, quantity: part, taken } of back) {
      for (const [id, amount] of this.moved.get(from) ?? []) brought.set(id, (brought.get(id) ?? fin(0)).add(amount.multiply(part).divide(taken, 12)));
    }
    this.add(rowId, brought);
  }

  /** `own`: the receipt rows whose goods these are before any other's */
  leave(rowId: number, quantity: FinancialDecimal, balance: FinancialDecimal, own: readonly number[] = []): void {
    if (this.held.size === 0 || !balance.isPositive()) return;
    const ownHeld = this.of(own, balance);
    const ofOwn = smaller(quantity, ownHeld);
    const [rest, others] = [quantity.subtract(ofOwn), balance.subtract(ownHeld)];
    const took = new Map<number, FinancialDecimal>();
    for (const [id, amount] of this.held) {
      const [part, whole] = own.includes(id) ? [ofOwn, ownHeld] : [rest, others];
      if (part.isPositive() && whole.isPositive()) took.set(id, smaller(amount.multiply(part).divide(whole, 12), amount));
    }
    for (const [id, amount] of took) this.held.set(id, this.held.get(id)!.subtract(amount));
    this.moved.set(rowId, took);
  }

  /** An outgoing row is undone: its goods are the ones it took */
  undoLeave(rowId: number): void {
    this.add(rowId, this.moved.get(rowId) ?? new Map());
    this.moved.delete(rowId);
  }

  /** An incoming row is undone: its own goods leave, and no more of a receipt stays than the stock holds */
  undoEnter(rowId: number, balanceAfter: FinancialDecimal): void {
    const brought = this.moved.get(rowId);
    const most = balanceAfter.isPositive() ? balanceAfter : fin(0);
    for (const [id, amount] of this.held) {
      const left = amount.subtract(brought?.get(id) ?? 0);
      this.held.set(id, smaller(left.isPositive() ? left : fin(0), most));
    }
    this.moved.delete(rowId);
  }

  private add(rowId: number, brought: ReadonlyMap<number, FinancialDecimal>): void {
    if (brought.size === 0) return;
    for (const [id, amount] of brought) this.held.set(id, (this.held.get(id) ?? fin(0)).add(amount));
    this.moved.set(rowId, new Map(brought));
  }
}
