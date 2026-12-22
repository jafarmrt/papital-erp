import { describe, expect, it } from 'vitest';
import {
  SEARCH_WORDS_MAX, searchNearness, searchRank, searchTextsOf, searchWords, type SearchableItem,
} from '../../lib/storefront/storefrontSearch';

/** v12 (full review fixes, package 6): the site's search box finds an item by its words, in any order and any field a buyer sees */
const necklace: SearchableItem = {
  name: 'گردنبند کاشی شمسه', sku: 'GN-101-A', category: 'گردنبند', shownCollections: ['نقش جهان'], color: 'لاجوردی', material: 'سفال و نقره‌ای',
  description: 'یک هدیهٔ ماندگار با نقش کاشی‌های اصفهان.',
};
const rank = (text: string, item = necklace) => searchRank(searchTextsOf(item), searchWords(text));

describe('the words of a search', () => {
  it('are cut at spaces, half-spaces and punctuation, each once, without joining words and endings', () => {
    expect(searchWords('  گوشواره‌های  نقره‌ای، با نگین و نگین ')).toEqual(['گوشواره', 'نقره', 'نگین']);
    expect(searchWords('GN-101-A')).toEqual(['gn101a']);
    expect(searchWords('آويز طلائی')).toEqual(['اویز', 'طلایی']);
    // only joining words: they are the search then; no letter or digit: no word
    expect(searchWords('با و')).toEqual(['با', 'و']);
    expect(searchWords(' ؟! ')).toEqual([]);
    expect(searchWords(Array.from({ length: 40 }, (_, i) => `w${i}`).join(' '))).toHaveLength(SEARCH_WORDS_MAX);
  });
});

describe('how an item answers a search', () => {
  it('finds every word in any order, by name and code first, then by what it is, then by its description', () => {
    for (const text of ['گردنبند', 'گردنبند شمسه', 'کاشی گردنبند', 'گردنبند  کاشی', 'گردن بند', 'گردن‌بند', 'كاشي', 'gn-101', 'GN 101']) expect(rank(text), text).toBe(0);
    for (const text of ['لاجوردی', 'سفال', 'شمسه لاجوردی', 'نقش جهان']) expect(rank(text), text).toBe(1);
    for (const text of ['هدیه', 'گردنبند هدیه', 'لاجوردی اصفهان']) expect(rank(text), text).toBe(2);
    for (const text of ['گوشواره', 'گردنبند یاقوت', '؟']) expect(rank(text), text).toBeNull();
  });

  it('reads a word of one or two letters at the start of a word only, never inside another', () => {
    expect(rank('مس')).toBeNull();
    expect(rank('مس', { ...necklace, material: 'نقره و مس' })).toBe(1);
    expect(rank('مس', { ...necklace, material: 'مسی' })).toBe(1);
  });

  it('never joins the end of one text to the start of the next', () => {
    expect(rank('شمسهgn')).toBeNull();
    expect(rank('گردنبندنقش')).toBeNull();
  });

  it('orders the near items of an empty search by the words found, then by those in the name, never by the description', () => {
    const near = (text: string, item = necklace) => searchNearness(searchTextsOf(item), searchWords(text));
    expect(near('گردنبند یاقوت')).toBeGreaterThan(0);
    expect(near('گردنبند لاجوردی یاقوت')).toBeGreaterThan(near('گردنبند زمرد یاقوت'));
    expect(near('شمسه یاقوت')).toBeGreaterThan(near('لاجوردی یاقوت'));
    expect(near('هدیه یاقوت')).toBe(0);
  });
});
