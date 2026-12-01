// Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7): a campaign page that asks for the sections of
// its «بستهٔ بخش‌ها» above its own list, with one titled group only (so no «گروه‌های این صفحه»). Run `npm run build` first.
import { afterAll, describe, expect, it } from 'vitest';
import { PARTS, site, stopMocks } from './campaignPartsSite';

afterAll(stopMocks);

describe('a campaign page with its block\'s sections first', () => {
  it('draws them above its list, and names no groups with one titled group', async () => {
    const one = PARTS.filter(part => !(part.kind === 'products' && part.title === 'هدیه تا یک میلیون تومان'));
    const html = await (await site(3990, { parts: one, partsFirst: true, listTitle: '' }))('/campaigns/yalda');
    expect(html.indexOf('data-page-section="text"')).toBeLessThan(html.indexOf('id="campaign-list"'));
    expect(html).toContain('>محصولات این صفحه</h2>');
    expect(html).not.toContain('گروه‌های این صفحه');
    expect(html).toMatch(/<section id="group-3"/);
    // the list ends the page, which keeps its padding below
    expect(html).toMatch(/<div class="pb-10 lg:pb-14"><div class="mx-auto max-w-7xl px-4 pt-6/);
  });
});
