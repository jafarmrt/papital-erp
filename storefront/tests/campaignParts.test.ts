// Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7): a campaign page draws the sections of its
// «بستهٔ بخش‌ها» (here a text, three rows of products and a FAQ) below its own list, with «گروه‌های این صفحه» linking to
// each titled row and to the list when it has a title. Run `npm run build` first.
import { afterAll, describe, expect, it } from 'vitest';
import { campaignPartsOf, listTitleOf, partAnchors } from '../app/lib/campaignParts';
import { PARTS, site, stopMocks } from './campaignPartsSite';

afterAll(stopMocks);

describe('a campaign page with the sections of its block', () => {
  it('draws them below its list, with a link to each titled group, the list first', async () => {
    const html = await (await site(3989, { parts: PARTS, partsFirst: false, listTitle: 'همهٔ هدیه‌های یلدا' }))('/campaigns/yalda');
    const nav = html.slice(html.indexOf('<nav aria-label="گروه‌های این صفحه"'), html.indexOf('</nav>', html.indexOf('گروه‌های این صفحه')));
    expect([...nav.matchAll(/<a href="#([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(m => [m[1], m[2]])).toEqual([
      ['campaign-list', 'همهٔ هدیه‌های یلدا'], ['group-3', 'ست‌های هدیه'], ['group-5', 'هدیه تا یک میلیون تومان'],
    ]);
    // each link leads to its own place, which leaves room under the sticky header
    expect(html).toMatch(/<section id="campaign-list" class="scroll-mt-28[^"]*" aria-labelledby="campaign-products"><h2 id="campaign-products"[^>]*>همهٔ هدیه‌های یلدا<\/h2>/);
    expect(html).toMatch(/<section id="group-3" data-page-section="products" data-tone="light" class="[^"]*scroll-mt-28/);
    expect(html).toMatch(/<section id="group-5" data-page-section="products"/);
    // the untitled row is drawn without an anchor; the empty row and the unknown part are not drawn
    expect(html.match(/data-page-section="products"/g)?.length).toBe(3);
    expect(html).not.toContain('ردیف خالی');
    expect(html).toContain('آمادهٔ هدیه می‌رسد');
    expect(html).toContain('<details');
    expect(html).toContain('کی می‌رسد؟');
    // the page's list, then the block's sections; the page has one h1, its own title
    expect(html.indexOf('id="campaign-list"')).toBeLessThan(html.indexOf('data-page-section="text"'));
    expect(html.match(/<h1/g)?.length).toBe(1);
    expect(html).toMatch(/<h2[^>]*>هدیه‌های این شب<\/h2>/);
    expect(html.indexOf('<nav aria-label="گروه‌های این صفحه"')).toBeLessThan(html.indexOf('id="campaign-list"'));
    // the sections end the page, so it takes no padding of its own below them
    expect(html).toMatch(/<div class=""><div class="mx-auto max-w-7xl px-4 pt-6/);
  });
});

describe('what the site keeps of the sections', () => {
  it('keeps the sections it knows, and a title as one line', () => {
    expect(campaignPartsOf(undefined)).toEqual([]);
    expect(campaignPartsOf('x')).toEqual([]);
    expect(campaignPartsOf([{ kind: 'rocket' }, { kind: 'button', background: 'white', label: 'همه', href: '/products' }]).map(p => p.kind)).toEqual(['button']);
    expect(listTitleOf('  دو\n خط ')).toBe('دو خط');
    expect(listTitleOf('‌')).toBe('');
    expect(listTitleOf(5)).toBe('');
    const parts = campaignPartsOf([{ kind: 'products', background: 'white', title: 'گروه', collection: '', products: [] }]);
    expect(partAnchors(parts).size).toBe(0);
  });
});
