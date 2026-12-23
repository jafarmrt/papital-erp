import { describe, expect, it } from 'vitest';
import { fin } from '../../lib/financialDecimal';
import { receiptValues, type MaterialIssue } from '../../services/managementView/projectReceiptValues';

// v12: what each production receipt of a project is worth at the corrected purchase prices of its materials; every figure by hand

/** rows are recorded in the order of their ids, and a correction at the id of the row before it and a half */
const issue = (movementId: number, cost: number, ...corrections: Array<[after: number, amount: number]>): MaterialIssue => ({
  movementId, cost: fin(cost), corrections: corrections.map(([after, amount]) => ({ at: after + 0.5, amount: fin(amount) })),
});
type Receipt = Parameters<typeof receiptValues>[0][number];
const receipt = (id: number, value: number, more: Partial<Receipt> & { tookAll?: boolean } = {}): Receipt => {
  const { tookAll = false, ...rest } = more;
  return { id, value: fin(value), documentId: id, receiptPricing: { at: id, tookAll }, ...rest };
};
const all = { tookAll: true };
const valuesOf = (receipts: Receipt[], issues: MaterialIssue[], voided: Array<Receipt & { voidedById: number }> = []) => {
  const values = receiptValues(receipts, voided.map(row => ({ ...row, projectId: 1, documentId: row.documentId ?? 0 })), issues);
  return receipts.map(row => values.get(row.id)?.round(4).toNumber());
};

describe('the receipts of a project at the purchase prices of today', () => {
  it('keeps the Kardex values while no correction came between the receipts, whatever they took', () => {
    expect(valuesOf([receipt(2, 700), receipt(3, 900, all)], [issue(1, 1_000)])).toEqual([700, 900]);
    expect(valuesOf([receipt(1, 0)], [])).toEqual([0]);
    // ten times too low and corrected after both; both were typed at what the products really cost
    expect(valuesOf([receipt(2, 500_000), receipt(3, 500_000)], [issue(1, 1_000_000, [3, 900_000])])).toEqual([500_000, 500_000]);
    // three equal products of which the third found nothing left
    expect(valuesOf([receipt(2, 50), receipt(3, 50), receipt(4, 50)], [issue(1, 120, [4, 20])])).toEqual([50, 50, 50]);
    // nothing was issued before the first
    expect(valuesOf([receipt(1, 100), receipt(3, 500)], [issue(2, 1_000, [3, 500])])).toEqual([100, 500]);
    // a correction before both
    expect(valuesOf([receipt(3, 300), receipt(4, 700, all)], [issue(1, 1_000, [2, 400])])).toEqual([300, 700]);
  });

  it('gives two equal products the same value when a price was corrected between their receipts', () => {
    // ten times too high: the second was typed at the right price, as nothing was left in progress
    expect(valuesOf([receipt(2, 500_000), receipt(3, 50_000)], [issue(1, 100_000, [2, -900_000])])).toEqual([50_000, 50_000]);
    // ten times too low: the second took the rest of the work in progress with the whole difference
    expect(valuesOf([receipt(2, 50_000), receipt(3, 950_000, all)], [issue(1, 1_000_000, [2, 900_000])])).toEqual([500_000, 500_000]);
    // a third too high: the second took what was left, which was less than its part
    expect(valuesOf([receipt(2, 100_000), receipt(3, 50_000, all)], [issue(1, 150_000, [2, -50_000])])).toEqual([75_000, 75_000]);
  });

  it('follows the receipts in the order they were recorded, and several corrections each in its time', () => {
    expect(valuesOf([receipt(3, 950_000, all), receipt(2, 50_000)], [issue(1, 1_000_000, [2, 900_000])])).toEqual([500_000, 500_000]);
    // 1,000, then 2,000, then 4,000: a quarter of it each time, and the rest
    expect(valuesOf([receipt(2, 250), receipt(3, 500), receipt(4, 3_250, all)], [issue(1, 4_000, [2, 1_000], [3, 2_000])])).toEqual([1_000, 1_000, 2_000]);
  });

  it('changes only the receipts that took the corrected material', () => {
    // the second material came after the first product had taken all of the first
    expect(valuesOf([receipt(2, 600), receipt(4, 400, all)], [issue(1, 600), issue(3, 900, [4, 500])])).toEqual([600, 900]);
    // an allocation without a Kardex row was there from the start
    expect(valuesOf([receipt(2, 600), receipt(4, 400)], [{ ...issue(1, 600), movementId: null }, issue(3, 900, [4, 500])])).toEqual([600, 900]);
  });

  it('splits a receipt of several products by their own values', () => {
    const [first, second] = [{ documentId: 9 }, { documentId: 10, tookAll: true }];
    expect(valuesOf([receipt(2, 100, first), receipt(3, 300, first), receipt(4, 275, second), receipt(5, 825, second)], [issue(1, 1_000, [3, 500])])).toEqual([200, 600, 50, 150]);
  });

  it('gives a receipt that completed the plan all that was left, also when more came later', () => {
    const [ring, pearl, later] = [receipt(2, 500), receipt(3, 1_500, all), issue(4, 70)];
    expect(valuesOf([ring, pearl, receipt(5, 70, all)], [issue(1, 2_000, [2, 1_000]), later])).toEqual([1_000, 1_000, 70]);
    // the second took less than its part, and still nothing of the first material is left for the third
    expect(valuesOf([receipt(2, 1_000), receipt(3, 500, all), receipt(5, 35)], [issue(1, 2_000, [2, -500], [5, 500]), later])).toEqual([1_000, 1_000, 35]);
  });

  it('gives back what a voided receipt took, so the one recorded in its place takes it', () => {
    // half of the material at a tenth of its price, and the rest with the whole difference; then the first again
    const voided = [{ ...receipt(2, 500), voidedById: 4 }];
    expect(valuesOf([receipt(3, 9_500, all), receipt(5, 500, all)], [issue(1, 10_000, [2, 9_000])], voided)).toEqual([5_000, 5_000]);
    // a price corrected once more, between the void and the new receipt
    expect(valuesOf([receipt(3, 9_500, all), receipt(5, 1_500, all)], [issue(1, 11_000, [2, 9_000], [4, 1_000])], voided)).toEqual([5_500, 5_500]);
  });

  it('keeps the value of a receipt typed at more than there was, and of one that found nothing', () => {
    // the first was typed at what the products cost, before the price was corrected ten times up
    expect(valuesOf([receipt(2, 500), receipt(3, 500)], [issue(1, 1_000, [2, 900])])).toEqual([500, 500]);
    // which takes nothing from the material that came after it
    expect(valuesOf([receipt(2, 1_500), receipt(4, 400)], [issue(1, 2_000, [4, 1_000]), issue(3, 900, [4, 500])])).toEqual([1_500, 900]);
    // from before the pricing of receipts was recorded: before every correction
    expect(valuesOf([receipt(2, 250, { receiptPricing: null }), receipt(3, 1_500)], [issue(1, 2_000, [2, 1_000])])).toEqual([500, 1_500]);
    expect(valuesOf([receipt(2, 0), receipt(3, 1_000), receipt(4, 500)], [issue(1, 2_000, [3, 1_000])])).toEqual([0, 2_000, 500]);
    expect(valuesOf([receipt(2, 500), receipt(3, 0, all)], [issue(1, 2_000, [2, 1_000])])).toEqual([1_000, 0]);
  });
});
