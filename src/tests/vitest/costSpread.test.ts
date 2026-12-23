import { describe, expect, it } from 'vitest';
import { fin } from '../../lib/financialDecimal';
import { spreadCost } from '../../services/documents/purchaseCorrection/costSpread';

const spread = (total: number, ...weights: number[]) => spreadCost(fin(total), weights.map(w => fin(w))).map(part => part.toNumber());

describe('spreading a cost over the lines of a purchase', () => {
  it('follows the weights', () => {
    expect(spread(4_000_000, 30_000_000, 10_000_000)).toEqual([3_000_000, 1_000_000]);
  });

  it('gives whole rials that add up to the total, the first of equal lines first', () => {
    expect(spread(1_000_000, 1, 1, 1)).toEqual([333_334, 333_333, 333_333]);
    expect(spread(2_000_000, 1, 1, 1)).toEqual([666_667, 666_667, 666_666]);
    expect(spread(100, 1, 1, 1, 1, 1, 1)).toEqual([17, 17, 17, 17, 16, 16]);
  });

  it('gives the rial left to the line that lost the largest part of one', () => {
    // 1.4, 1.3 and 7.3 lose 0.4, 0.3 and 0.3
    expect(spread(10, 14, 13, 73)).toEqual([2, 1, 7]);
    // 2.6, 2.6 and 4.8 lose 0.6, 0.6 and 0.8
    expect(spread(10, 26, 26, 48)).toEqual([3, 2, 5]);
  });

  it('leaves small lines out of a cost of a few rials, and gives nothing without a weight', () => {
    expect(spread(1, 1, 1000)).toEqual([0, 1]);
    expect(spread(500, 0, 0)).toEqual([0, 0]);
    expect(spread(500, 7)).toEqual([500]);
  });
});
