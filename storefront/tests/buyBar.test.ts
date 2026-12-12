import { describe, expect, it } from 'vitest';
import { buyBarWanted } from '../app/components/StickyBuyBar';

const page = { ordering: true, notForGroup: false, out: false, choices: 5, retailPrice: '14500000' };

describe('site review fix 3a: when a product page draws the buy bar', () => {
  it('draws it for a product that can be added now', () => {
    expect(buyBarWanted(page)).toBe(true);
  });

  it('draws none while the site takes no orders, for a product out of stock or one the group does not buy', () => {
    expect(buyBarWanted({ ...page, ordering: false })).toBe(false);
    expect(buyBarWanted({ ...page, out: true })).toBe(false);
    expect(buyBarWanted({ ...page, notForGroup: true })).toBe(false);
  });

  it('draws none with no count left to pick, or with no price to show', () => {
    expect(buyBarWanted({ ...page, choices: 0 })).toBe(false);
    expect(buyBarWanted({ ...page, retailPrice: '' })).toBe(false);
    expect(buyBarWanted({ ...page, retailPrice: 'x' })).toBe(false);
  });
});
