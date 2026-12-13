// Site design piece 12 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.8): «کاشی‌های عکس‌دار» and «گام‌ها» as the site
// keeps and draws them: a tile with its photo and name, the whole card one link; numbered steps with an optional photo.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { sitePageSection } from '../app/lib/pages';
import { PageSections } from '../app/components/PageSections';

const SHA = (n: number) => String(n).repeat(64).slice(0, 64);
const image = (n: number, alt = `عکس ${n}`) => ({ sha256: SHA(n), width: 1080, height: 1350, alt, thumb: true });
const tile = (n: number, over: Record<string, unknown> = {}) => ({ image: image(n), title: `کاشی ${n}`, text: 'انتخاب سریع', href: '/products?max=1000000', external: false, ...over });
const tiles = (list: unknown, over: Record<string, unknown> = {}) => ({ kind: 'tiles', background: 'white', title: 'خرید سریع', buttonLabel: '', buttonHref: '', tiles: list, ...over });
const steps = (list: unknown, over: Record<string, unknown> = {}) => ({ kind: 'steps', background: 'dark', title: 'چطور ساخته می‌شود', buttonLabel: 'دربارهٔ ما', buttonHref: '/about', steps: list, ...over });
const draw = (raw: unknown[], keepHeader = false) => {
  const sections = raw.flatMap(part => sitePageSection(part) ?? []);
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PageSections, { sections, shipping: null, header: null, keepHeader })));
};

describe('the tiles part on the site', () => {
  it('keeps a tile only with its photo and name, checks its link again and reads six at most', () => {
    const kept = sitePageSection(tiles([
      tile(1, { title: ' گوشواره\nها ' }), tile(2, { image: { sha256: 'x' } }), tile(3, { title: '‌' }), tile(4, { href: 'javascript:alert(1)' }),
      tile(5, { href: 'https://instagram.com/x', external: false }), tile(6, { href: '/p/x', external: true }), tile(7), tile(8),
    ]));
    expect(kept?.kind).toBe('tiles');
    const list = kept?.kind === 'tiles' ? kept.tiles : [];
    // the first six sent are read: two of them were no tile
    expect(list.map(t => t.title)).toEqual(['گوشواره ها', 'کاشی 4', 'کاشی 5', 'کاشی 6']);
    expect(list.map(t => [t.href, t.external])).toEqual([['/products?max=1000000', false], ['', false], ['https://instagram.com/x', true], ['/p/x', false]]);
    expect(sitePageSection(tiles([tile(1, { image: null })]))).toBeNull();
    expect(sitePageSection(tiles('x'))).toBeNull();
  });

  it('draws each tile as one card with its name under the photo, two columns, four from lg up to four tiles', () => {
    const html = draw([tiles([tile(1), tile(2, { href: '', text: '' }), tile(3, { href: 'https://instagram.com/x' })], { buttonLabel: 'همهٔ محصولات', buttonHref: '/products' })]);
    expect(html).toContain('data-page-section="tiles"');
    expect(html).toContain('>خرید سریع</h1>');
    expect(html).toMatch(/<ul class="grid grid-cols-2 gap-3 lg:gap-5 lg:grid-cols-4">/);
    // a path of the site, a card with no link, an outside address
    expect(html).toMatch(/<a data-tone="light" class="group flex[^"]*" href="\/products\?max=1000000" data-discover="true"><div class="aspect-\[4\/5\][^"]*"><img [^>]*alt="عکس 1"/);
    expect(html).toMatch(/<div data-tone="light" class="group flex[^"]*"><div class="aspect-\[4\/5\]/);
    expect(html).toMatch(/<a href="https:\/\/instagram.com\/x" data-tone="light" rel="noopener noreferrer" class="group flex/);
    expect(html).toContain('<span class="font-bold break-words lg:text-lg">کاشی 1</span><span class="text-sm');
    expect(html).toContain('>همهٔ محصولات</a>');
    expect(draw([tiles([1, 2, 3, 4, 5].map(n => tile(n)))])).toContain('lg:grid-cols-3');
  });
});

describe('the steps part on the site', () => {
  it('keeps a step with its title, its photo when it has one, four at most', () => {
    const kept = sitePageSection(steps([{ title: 'طرح', text: 'با دست', image: image(1) }, { title: '', text: 'بی عنوان', image: null }, { title: 'رنگ', text: '', image: null }, 'x', { title: '۳' }, { title: '۴' }]));
    const list = kept?.kind === 'steps' ? kept.steps : [];
    expect(list.map(s => [s.title, s.image !== null])).toEqual([['طرح', true], ['رنگ', false]]);
    expect(sitePageSection(steps([{ title: ' ', text: 'x' }]))).toBeNull();
  });

  it('draws numbered cards in order, the number for the eye, a photo only when given', () => {
    const html = draw([steps([{ title: 'طرح و برش', text: 'با دست', image: image(1) }, { title: 'رنگ و نقش', text: '', image: null }, { title: 'بسته‌بندی', text: 'آمادهٔ هدیه', image: null }])], true);
    expect(html).toContain('data-page-section="steps"');
    expect(html).toContain('<ol class="grid gap-4 lg:gap-5 sm:grid-cols-2 lg:grid-cols-3">');
    expect(html.match(/<li /g)).toHaveLength(3);
    expect([...html.matchAll(/<span class="block font-heading[^"]*" aria-hidden="true">([^<]+)<\/span><h3[^>]*>([^<]+)<\/h3>/g)].map(m => [m[1], m[2]]))
      .toEqual([['۱', 'طرح و برش'], ['۲', 'رنگ و نقش'], ['۳', 'بسته‌بندی']]);
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toContain('>چطور ساخته می‌شود</h2>');
    expect(html).toContain('>دربارهٔ ما</a>');
  });
});
