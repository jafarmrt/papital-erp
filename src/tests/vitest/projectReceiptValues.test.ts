import { describe, expect, it } from 'vitest';
import { fin } from '../../lib/financialDecimal';
import type { ItemMovement } from '../../services/managementView/projectProfitFacts';
import { receiptValues, type MaterialIssue } from '../../services/managementView/projectReceiptValues';

// v12: what each production receipt of a project is worth at the corrected purchase prices of its materials; every figure by hand
const [A, B, C] = [1, 2, 3];

/** rows are recorded in the order of their ids, and a correction at the id of the row before it and a half */
const issue = (movementId: number, cost: number, ...corrections: Array<[after: number, amount: number]>): MaterialIssue => ({
  movementId, cost: fin(cost), corrections: corrections.map(([after, amount]) => ({ at: after + 0.5, amount: fin(amount) })),
});
const receipt = (id: number, itemId: number, value: number, more: Partial<ItemMovement> & { tookAll?: boolean } = {}): ItemMovement => {
  const { tookAll = false, ...rest } = more;
  return {
    id, itemId, day: '2026-05-01', type: 'in', quantity: fin(10), value: fin(value), documentType: 'production_receipt', documentId: id, documentKind: 'production_receipt', documentProjectId: 1,
    returnOfDocumentId: null, receiptPricing: { at: id, tookAll }, allocationProjectId: null, allocationReleased: false, ...rest,
  };
};
const valuesOf = (receipts: ItemMovement[], ...issues: MaterialIssue[]) => {
  const values = receiptValues(receipts, issues);
  return receipts.map(row => values.get(row.id)?.round(4).toNumber());
};

describe('the receipts of a project at the purchase prices of today', () => {
  it('keeps the Kardex value while no price was corrected, whatever the receipts took', () => {
    expect(valuesOf([receipt(2, A, 700), receipt(3, B, 900, { tookAll: true })], issue(1, 1_000))).toEqual([700, 900]);
    expect(valuesOf([receipt(1, A, 0)])).toEqual([0]);
  });

  it('gives two equal products the same value when a price was corrected between their receipts', () => {
    // ten times too high: the second was typed at the right price, as nothing was left in progress
    expect(valuesOf([receipt(2, A, 500_000), receipt(3, B, 50_000)], issue(1, 100_000, [2, -900_000]))).toEqual([50_000, 50_000]);
    // ten times too low: the second took the rest of the work in progress with the whole difference
    expect(valuesOf([receipt(2, A, 50_000), receipt(3, B, 950_000, { tookAll: true })], issue(1, 1_000_000, [2, 900_000]))).toEqual([500_000, 500_000]);
    // a quarter too high: the second took what was left, which was less than its part
    expect(valuesOf([receipt(2, A, 100_000), receipt(3, B, 50_000, { tookAll: true })], issue(1, 150_000, [2, -50_000]))).toEqual([75_000, 75_000]);
  });

  it('reads a receipt after the correction at its own price, and several corrections each in its time', () => {
    expect(valuesOf([receipt(3, A, 300), receipt(4, B, 700, { tookAll: true })], issue(1, 1_000, [2, 400]))).toEqual([300, 700]);
    // 1,000, then 2,000, then 4,000: a quarter of it each time, and the rest
    const steps = issue(1, 4_000, [2, 1_000], [3, 2_000]);
    expect(valuesOf([receipt(2, A, 250), receipt(3, B, 500), receipt(4, C, 3_250, { tookAll: true })], steps)).toEqual([1_000, 1_000, 2_000]);
  });

  it('changes only the receipts that took the corrected material', () => {
    // the second material came after the first product had taken all of the first
    expect(valuesOf([receipt(2, A, 600), receipt(4, B, 400, { tookAll: true })], issue(1, 600), issue(3, 900, [4, 500]))).toEqual([600, 900]);
    // an allocation without a Kardex row was there from the start
    expect(valuesOf([receipt(2, A, 600), receipt(4, B, 400)], { ...issue(1, 600), movementId: null }, issue(3, 900, [4, 500]))).toEqual([600, 900]);
  });

  it('splits a receipt of several products by their own values', () => {
    const document = { documentId: 9 };
    expect(valuesOf([receipt(2, A, 100, document), receipt(3, B, 300, document), receipt(4, C, 100, { tookAll: true })], issue(1, 1_000, [3, 500]))).toEqual([200, 600, 200]);
  });

  it('lets the last receipt that completed the plan take the rest, not one before it or an extra one after it', () => {
    // the first receipt of A was voided after B had completed the plan, so A came again and completed it
    expect(valuesOf([receipt(3, B, 500, { tookAll: true }), receipt(4, A, 500, { tookAll: true })], issue(1, 2_000, [4, 1_000]))).toEqual([1_000, 1_000]);
    expect(valuesOf([receipt(2, A, 500), receipt(3, B, 1_500, { tookAll: true }), receipt(4, C, 70)], issue(1, 2_000, [2, 1_000]))).toEqual([1_000, 1_000, 70]);
    // the second took less than its part, and still nothing of the material is left for the third
    expect(valuesOf([receipt(2, A, 1_000), receipt(3, B, 500, { tookAll: true }), receipt(4, C, 70)], issue(1, 2_000, [2, -500], [4, 500]))).toEqual([1_000, 1_000, 70]);
  });

  it('keeps what a receipt entered at where nothing was left to take', () => {
    expect(valuesOf([receipt(2, A, 1_500), receipt(3, B, 200)], issue(1, 2_000, [3, 1_000]))).toEqual([3_000, 200]);
    // from before the pricing of receipts was recorded: before every correction
    expect(valuesOf([receipt(2, A, 250, { receiptPricing: null }), receipt(3, B, 1_500)], issue(1, 2_000, [2, 1_000]))).toEqual([500, 1_500]);
    expect(valuesOf([receipt(2, A, 0), receipt(3, B, 1_000)], issue(1, 2_000, [3, 1_000]))).toEqual([0, 2_000]);
    // the first took more than there was, which takes nothing from the material that came after it
    expect(valuesOf([receipt(2, A, 1_500), receipt(4, B, 400)], issue(1, 2_000, [4, 1_000]), issue(3, 900, [4, 500]))).toEqual([3_000, 900]);
  });
});
