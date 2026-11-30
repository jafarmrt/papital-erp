import { describe, expect, it } from 'vitest';
import {
  bestSaleOf, normalizedSale, saleCovers, salePriceOf, saleProblem, saleStatus, type LiveSale, type SaleValues,
} from '../../lib/storefront/storefrontSaleRules';

/**
 * v12 phase 11a (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.2, §8.3): the rules of a timed sale of the site. The price
 * is the base less the percent, rounded down to a whole toman, so a buyer never pays more than the percent promised; of
 * several sales on an item the lower price applies (a tie goes to the older sale); a group's buyer gets only a sale
 * opened to the group; and the «٪» shown is the one the rounded price really gives.
 */
const sale = (over: Partial<SaleValues> = {}): SaleValues => ({
  title: 'حراج یلدا', percent: 20, scope: 'items', itemIds: [7], category: '', collection: '', groupIds: [],
  startsOn: '2026-12-01', endsOn: '2026-12-10', isActive: true, ...over,
});
const live = (over: Partial<LiveSale> = {}): LiveSale => ({
  id: 1, percent: 20, scope: 'all', itemIds: [], category: '', collection: '', groupIds: [], endsOn: '2026-12-10', ...over,
});
const item = { itemId: 7, category: 'گوشواره', collections: ['ایرانشهر'] };

describe('salePriceOf', () => {
  it('takes the percent off and rounds down to a whole toman', () => {
    expect(salePriceOf('1000000', 20)).toBe('800000');
    // 1,234,567 × 0.85 = 1,049,381.95 → 1,049,380 (whole toman, rounded down)
    expect(salePriceOf('1234567', 15)).toBe('1049380');
    expect(salePriceOf('99', 1)).toBe('90');
  });

  it('gives no sale when nothing would be left or taken off, or the input is not a price', () => {
    expect(salePriceOf('10', 1)).toBeNull();
    expect(salePriceOf('5', 90)).toBeNull();
    expect(salePriceOf('0', 20)).toBeNull();
    expect(salePriceOf('1000.5', 20)).toBeNull();
    expect(salePriceOf('1000', 0)).toBeNull();
    expect(salePriceOf('1000', 91)).toBeNull();
    expect(salePriceOf('1000', 2.5)).toBeNull();
  });

  it('is exact on amounts beyond a float', () => {
    expect(salePriceOf('99999999999999999990', 10)).toBe('89999999999999999990');
  });
});

describe('saleCovers', () => {
  it('reads the scope', () => {
    expect(saleCovers(live({ scope: 'all' }), item)).toBe(true);
    expect(saleCovers(live({ scope: 'items', itemIds: [7] }), item)).toBe(true);
    expect(saleCovers(live({ scope: 'items', itemIds: [8] }), item)).toBe(false);
    expect(saleCovers(live({ scope: 'category', category: 'گوشواره' }), item)).toBe(true);
    expect(saleCovers(live({ scope: 'category', category: 'گردنبند' }), item)).toBe(false);
    expect(saleCovers(live({ scope: 'collection', collection: 'ایرانشهر' }), item)).toBe(true);
    expect(saleCovers(live({ scope: 'collection', collection: '' }), { ...item, collections: [''] })).toBe(false);
  });
});

describe('bestSaleOf', () => {
  it('picks the lower price, and the older sale on a tie', () => {
    const sales = [live({ id: 3, percent: 10 }), live({ id: 5, percent: 30, endsOn: '2026-12-05' }), live({ id: 4, percent: 30 })];
    expect(bestSaleOf(sales, item, '1000000', null)).toEqual({ saleId: 4, price: '700000', basePrice: '1000000', percent: 30, endsOn: '2026-12-10' });
  });

  it('gives a group buyer only a sale opened to the group, on the group price', () => {
    const sales = [live({ id: 1, percent: 40 }), live({ id: 2, percent: 10, groupIds: [9] })];
    expect(bestSaleOf(sales, item, '500000', 9)?.saleId).toBe(2);
    expect(bestSaleOf(sales, item, '500000', 9)?.price).toBe('450000');
    expect(bestSaleOf(sales, item, '500000', 8)).toBeNull();
    expect(bestSaleOf(sales, item, '1000000', null)?.saleId).toBe(1);
  });

  it('gives a guest a sale opened to groups too: groups are added, never instead of retail', () => {
    expect(bestSaleOf([live({ id: 2, percent: 10, groupIds: [9] })], item, '500000', null)?.saleId).toBe(2);
  });

  it('shows the percent the rounded price really gives, never less than the sale', () => {
    // 109 × 0.99 = 107.91 → 100: 8.26% off, shown as 8 (the price is rounded down, so the buyer gets more off)
    expect(bestSaleOf([live({ percent: 1 })], item, '109', null)).toMatchObject({ price: '100', percent: 8 });
    // 1,099 × 0.99 = 1,088.01 → 1,080: 1.73% off, shown as 1
    expect(bestSaleOf([live({ percent: 1 })], item, '1099', null)?.percent).toBe(1);
    expect(bestSaleOf([live({ percent: 15 })], item, '1234567', null)?.percent).toBe(15);
  });

  it('is null with no sale that covers the item', () => {
    expect(bestSaleOf([live({ scope: 'items', itemIds: [8] })], item, '1000', null)).toBeNull();
    expect(bestSaleOf([], item, '1000', null)).toBeNull();
  });
});

describe('normalizedSale and saleProblem', () => {
  it('keeps only the field of its scope, items once each and groups ascending', () => {
    const v = normalizedSale(sale({ title: '  حراج  ', scope: 'category', category: ' گوشواره ', collection: 'x', itemIds: [1, 1], groupIds: [5, 2, 5] }));
    expect(v).toMatchObject({ title: 'حراج', category: 'گوشواره', collection: '', itemIds: [], groupIds: [2, 5] });
    expect(normalizedSale(sale({ itemIds: [3, 1, 3] })).itemIds).toEqual([3, 1]);
  });

  it('refuses what cannot be saved', () => {
    const code = (over: Partial<SaleValues>) => saleProblem(normalizedSale(sale(over)))?.code ?? null;
    expect(code({})).toBeNull();
    expect(code({ title: '' })).toBe('STOREFRONT_SALE_TITLE_INVALID');
    expect(code({ title: 'یک\nدو' })).toBe('STOREFRONT_SALE_TITLE_INVALID');
    expect(code({ title: 'یک\u0085دو' })).toBe('STOREFRONT_SALE_TITLE_INVALID');
    expect(code({ title: 'حراج \u202eیلدا' })).toBe('STOREFRONT_SALE_TITLE_INVALID');
    expect(code({ percent: 0 })).toBe('STOREFRONT_SALE_PERCENT_INVALID');
    expect(code({ percent: 91 })).toBe('STOREFRONT_SALE_PERCENT_INVALID');
    expect(code({ percent: 12.5 })).toBe('STOREFRONT_SALE_PERCENT_INVALID');
    expect(code({ itemIds: [] })).toBe('STOREFRONT_SALE_ITEMS_REQUIRED');
    expect(code({ itemIds: Array.from({ length: 201 }, (_, i) => i + 1) })).toBe('STOREFRONT_SALE_ITEMS_TOO_MANY');
    expect(code({ scope: 'category', category: '' })).toBe('STOREFRONT_SALE_CATEGORY_REQUIRED');
    expect(code({ scope: 'collection', collection: '' })).toBe('STOREFRONT_SALE_COLLECTION_REQUIRED');
    expect(code({ scope: 'all' })).toBeNull();
    expect(code({ groupIds: [0] })).toBe('STOREFRONT_SALE_GROUP_INVALID');
    expect(code({ startsOn: '' })).toBe('STOREFRONT_SALE_DATE_INVALID');
    expect(code({ endsOn: '' })).toBe('STOREFRONT_SALE_DATE_INVALID');
    expect(code({ endsOn: '2026-02-30' })).toBe('STOREFRONT_SALE_DATE_INVALID');
    expect(code({ startsOn: '2026-12-11' })).toBe('STOREFRONT_SALE_DATE_INVALID');
  });
});

describe('saleStatus', () => {
  it('is live only while on and inside its days, both ends included', () => {
    const days = { startsOn: '2026-12-01', endsOn: '2026-12-10' };
    expect(saleStatus({ ...days, isActive: false }, '2026-12-05')).toBe('off');
    expect(saleStatus({ ...days, isActive: true }, '2026-11-30')).toBe('scheduled');
    expect(saleStatus({ ...days, isActive: true }, '2026-12-01')).toBe('live');
    expect(saleStatus({ ...days, isActive: true }, '2026-12-10')).toBe('live');
    expect(saleStatus({ ...days, isActive: true }, '2026-12-11')).toBe('ended');
  });
});
