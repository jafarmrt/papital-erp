import { describe, expect, it } from 'vitest';
import {
  catalogFilterCounts, filteredItems, needsAllStock, priceBounds, type CatalogFilterItem, type CatalogFilterQuery,
} from '../../lib/storefront/storefrontCatalogFilters';
import { searchTextsOf, searchWords } from '../../lib/storefront/storefrontSearch';

/** v12 phase 12a (start plan V12_SITE_NEXT_START_PLAN.md §9.2): the filters of the site's product lists and their counts */

const texts = (name: string) => searchTextsOf({ name, sku: '', category: '', shownCollections: [], color: '', material: '', description: '' });
const item = (itemId: number, over: Partial<CatalogFilterItem> = {}): CatalogFilterItem => ({
  itemId, category: 'گوشواره', collections: ['ایرانشهر'], retailPrice: '10000000', sale: null, color: '', material: '', searchTexts: texts(''), ...over,
});
const none: CatalogFilterQuery = { collection: '', category: '', words: null, minPrice: '', maxPrice: '', inStock: false, onSale: false, color: '', material: '' };
const list = [
  item(1, { retailPrice: '5000000', color: 'آبی', material: 'نقره', sale: { percent: 20 } }),
  item(2, { retailPrice: '12000000', color: 'سبز', material: 'نقره' }),
  item(3, { category: 'گردنبند', retailPrice: '30000000', color: 'آبی', material: 'برنج', collections: ['یلدا'] }),
  item(4, { category: 'گردنبند', retailPrice: '8000000', color: 'آبی', material: 'نقره', sale: { percent: 10 } }),
];
const inStock = (id: number) => id !== 2 && id !== 4;
const ids = (rows: CatalogFilterItem[]) => rows.map(r => r.itemId);

describe('the filters of a product list', () => {
  it('with no filter keeps the whole list in its order', () => {
    expect(ids(filteredItems(list, none, inStock))).toEqual([1, 2, 3, 4]);
  });

  it('a price range reads the shown price (after a sale) and both bounds are inclusive', () => {
    expect(ids(filteredItems(list, { ...none, minPrice: '5000000', maxPrice: '12000000' }, inStock))).toEqual([1, 2, 4]);
    expect(ids(filteredItems(list, { ...none, minPrice: '12000001' }, inStock))).toEqual([3]);
    expect(ids(filteredItems(list, { ...none, maxPrice: '4999999' }, inStock))).toEqual([]);
  });

  it('a swapped range is read the right way round, and a bound that is not whole rials is no bound', () => {
    expect(priceBounds('12000000', '5000000')).toEqual({ min: 5000000n, max: 12000000n });
    expect(priceBounds('1e7', '-5')).toEqual({ min: null, max: null });
    expect(ids(filteredItems(list, { ...none, minPrice: '12000000', maxPrice: '5000000' }, inStock))).toEqual([1, 2, 4]);
  });

  it('only in stock, only on sale, a colour and a material, together with a category', () => {
    expect(ids(filteredItems(list, { ...none, inStock: true }, inStock))).toEqual([1, 3]);
    expect(ids(filteredItems(list, { ...none, onSale: true }, inStock))).toEqual([1, 4]);
    expect(ids(filteredItems(list, { ...none, color: 'آبی', material: 'نقره' }, inStock))).toEqual([1, 4]);
    expect(ids(filteredItems(list, { ...none, category: 'گردنبند', onSale: true }, inStock))).toEqual([4]);
    expect(ids(filteredItems(list, { ...none, collection: 'یلدا' }, inStock))).toEqual([3]);
  });

  it('a search reads the folded text it is given', () => {
    const named = [item(1, { searchTexts: texts('گوشواره ایرانشهر') }), item(2, { searchTexts: texts('گردنبند یلدا') })];
    expect(ids(filteredItems(named, { ...none, words: searchWords('یلدا') }, inStock))).toEqual([2]);
  });
});

describe('the counts of the filter choices', () => {
  it('count each choice under every other filter but its own group', () => {
    const counts = catalogFilterCounts(list, { ...none, color: 'آبی', category: 'گردنبند' }, inStock);
    // colours under «گردنبند» only (the colour itself left out): both necklaces are blue
    expect(counts.colors).toEqual([{ name: 'آبی', count: 2 }]);
    // categories under «آبی» only: one blue earring, two blue necklaces
    expect(counts.categories).toEqual([{ name: 'گردنبند', count: 2 }, { name: 'گوشواره', count: 1 }]);
    expect(counts.materials).toEqual([{ name: 'برنج', count: 1 }, { name: 'نقره', count: 1 }]);
    expect(counts.inStock).toBe(1);
    expect(counts.onSale).toBe(1);
    expect(counts.price).toEqual({ min: '8000000', max: '30000000' });
  });

  it('a price range does not narrow its own min and max, and an empty list has no range', () => {
    expect(catalogFilterCounts(list, { ...none, minPrice: '9000000' }, inStock).price).toEqual({ min: '5000000', max: '30000000' });
    expect(catalogFilterCounts(list, { ...none, words: searchWords('هیچ') }, inStock).price).toBeNull();
  });

  it('a colour or material saved with spaces around it is one choice with the same, and its filter finds it', () => {
    // red before: «آبی » and «آبی» were two choices that look alike, and the site's trimmed «آبی» found only one of them
    const spaced = [item(1, { color: 'آبی ', material: ' نقره' }), item(2, { color: 'آبی', material: 'نقره' })];
    expect(catalogFilterCounts(spaced, none, () => true).colors).toEqual([{ name: 'آبی', count: 2 }]);
    expect(catalogFilterCounts(spaced, none, () => true).materials).toEqual([{ name: 'نقره', count: 2 }]);
    expect(ids(filteredItems(spaced, { ...none, color: 'آبی', material: 'نقره' }, () => true))).toEqual([1, 2]);
  });

  it('an empty colour or material is no choice', () => {
    const counts = catalogFilterCounts([item(9)], none, () => true);
    expect(counts.colors).toEqual([]);
    expect(counts.materials).toEqual([]);
    expect(counts.collections).toEqual([{ name: 'ایرانشهر', count: 1 }]);
  });

  it('the stock of every item is read only for «only in stock» or the counts', () => {
    expect(needsAllStock({ inStock: false }, false)).toBe(false);
    expect(needsAllStock({ inStock: true }, false)).toBe(true);
    expect(needsAllStock({ inStock: false }, true)).toBe(true);
  });
});
