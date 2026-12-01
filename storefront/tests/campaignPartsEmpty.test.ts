// Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7), second review: a campaign page whose block has
// only a row of products, every one of which has left the site. Nothing of the block is drawn: no empty band, no groups,
// and the page keeps its padding below its own list. Run `npm run build` first.
import { afterAll, describe, expect, it } from 'vitest';
import { PARTS, site, stopMocks } from './campaignPartsSite';

afterAll(stopMocks);

describe('a campaign page whose block has nothing to show', () => {
  it('draws no band for it and keeps its padding below the list', async () => {
    const empty = PARTS.filter(part => part.kind === 'products' && Array.isArray(part.products) && part.products.length === 0);
    expect(empty).toHaveLength(1);
    const html = await (await site(3992, { parts: empty, partsFirst: false, listTitle: '' }))('/campaigns/yalda');
    expect(html).not.toContain('data-page-section=');
    expect(html).not.toContain('<div class="mt-10">');
    expect(html).not.toContain('گروه‌های این صفحه');
    expect(html).toMatch(/<div class="pb-10 lg:pb-14"><div class="mx-auto max-w-7xl px-4 pt-6/);
  });
});
