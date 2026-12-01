// Site design piece 13 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.9): «خرید از روی عکس» as the site keeps and draws
// it: the photo uncut with numbered spots where the owner put them, each a link to its product's card beside the photo.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { sitePageSection } from '../app/lib/pages';
import { groupPricedSections, showsProducts, type GroupPrices } from '../app/lib/groupPrices';
import { PageSections } from '../app/components/PageSections';

const SHA = (n: number) => String(n).repeat(64).slice(0, 64);
const image = { sha256: SHA(1), width: 1200, height: 1500, alt: 'میز چیده', thumb: true };
const card = (slug: string, name: string, over: Record<string, unknown> = {}) => ({
  slug, name, retailPrice: '1200000', cover: null, stock: { status: 'in_stock' }, compareAtPrice: null, discountPercent: null, ...over,
});
const spot = (x: unknown, y: unknown, product: unknown) => ({ x, y, product });
const photo = (spots: unknown, over: Record<string, unknown> = {}) => ({
  kind: 'shopPhoto', background: 'white', title: 'یک میز چیده', text: 'هر چه روی میز است', image, imageSide: 'right', buttonLabel: '', buttonHref: '', spots, ...over,
});
const draw = (raw: unknown[]) => {
  const sections = raw.flatMap(part => sitePageSection(part) ?? []);
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PageSections, { sections, shipping: null, header: null, keepHeader: true })));
};

describe('the shop-the-photo part on the site', () => {
  it('keeps a spot only with a whole place on the photo and a product card, each product once, five at most', () => {
    const kept = sitePageSection(photo([
      spot(30, 60, card('plate', 'بشقاب')), spot(101, 10, card('bowl', 'کاسه')), spot(10.5, 10, card('vase', 'گلدان')), spot(10, 10, { slug: '../x', name: 'x', retailPrice: '1' }),
      spot(0, 100, card('cup', 'فنجان')), spot(5, 5, card('plate', 'بشقاب دوباره')), spot(1, 1, card('jug', 'پارچ')), spot(2, 2, card('tray', 'سینی')),
    ], { imageSide: 'up', buttonHref: 'javascript:alert(1)', buttonLabel: 'همه' }));
    expect(kept?.kind).toBe('shopPhoto');
    if (kept?.kind !== 'shopPhoto') return;
    // the first five sent are read: the place off the photo, the half percent and the unsafe address were no spot
    expect(kept.spots.map(s => [s.x, s.y, s.product.slug])).toEqual([[30, 60, 'plate'], [0, 100, 'cup']]);
    expect([kept.imageSide, kept.buttonHref]).toEqual(['right', '']);
    expect(sitePageSection(photo([spot(10, 10, card('plate', 'بشقاب'))], { image: null }))).toBeNull();
    expect(sitePageSection(photo([spot(200, 10, card('plate', 'بشقاب'))]))).toBeNull();
    expect(sitePageSection(photo('x'))).toBeNull();
  });

  it('draws the photo uncut with each numbered spot a link to its product\'s card beside it', () => {
    const html = draw([photo([spot(30, 60, card('plate', 'بشقاب', { compareAtPrice: '1500000', discountPercent: 20 })), spot(70, 20, card('bowl', 'کاسه'))], { imageSide: 'left', buttonLabel: 'همهٔ ظرف‌ها', buttonHref: '/products' })]);
    expect(html).toContain('data-page-section="shopPhoto"');
    expect(html).toContain('>یک میز چیده</h2>');
    expect(html).toMatch(/<div class="relative min-w-0 lg:order-last"><img [^>]*alt="میز چیده"[^>]*class="h-auto max-w-full block w-full rounded-surface"/);
    // a spot's centre kept half a spot inside the photo, so one on the very edge never sticks out past the page
    const links = [...html.matchAll(/<a href="#(shop-[\w-]+)" style="left:clamp\(1\.125rem, (\d+)%, calc\(100% - 1\.125rem\)\);top:clamp\(1\.125rem, (\d+)%, calc\(100% - 1\.125rem\)\)" aria-label="([^"]+)"[^>]*>([^<]+)<\/a>/g)]
      .map(m => [m[2], m[3], m[4], m[5], m[1]]);
    expect(links.map(l => l.slice(0, 4))).toEqual([['30', '60', 'قطعهٔ ۱: بشقاب', '۱'], ['70', '20', 'قطعهٔ ۲: کاسه', '۲']]);
    // each spot leads to the card of its own product
    const cardOf = (anchor: string) => html.slice(html.indexOf(`id="${anchor}"`)).split('</li>')[0];
    expect(cardOf(links[0][4])).toContain('href="/p/plate"');
    expect(cardOf(links[1][4])).toContain('href="/p/bowl"');
    expect(html).toMatch(/data-was-price[^>]*>.*<del>/);
    expect(html).toContain('>همهٔ ظرف‌ها</a>');
  });

  it('gives the white cards the light focus ring on a deep ground, and says when a product is sold out', () => {
    const html = draw([photo([spot(1, 1, card('plate', 'بشقاب', { stock: { status: 'out' } }))], { background: 'dark' })]);
    expect(html).toMatch(/<ol data-tone="light" class="min-w-0 space-y-3">/);
    expect(html).toMatch(/<li [^>]*id="shop-[^"]+-1"[^>]*>.*ناموجود/);
  });

  it('gives two such parts on a page anchors of their own, and leaves out a part with no spot', () => {
    const html = draw([photo([spot(1, 1, card('plate', 'بشقاب'))]), photo([spot(2, 2, card('bowl', 'کاسه'))], { title: 'دوم' }), photo([])]);
    const anchors = [...html.matchAll(/ id="(shop-[\w-]+)"/g)].map(m => m[1]);
    expect(anchors).toHaveLength(2);
    expect(new Set(anchors).size).toBe(2);
    expect(html.match(/data-page-section="shopPhoto"/g)).toHaveLength(2);
  });

  it('prices each spot\'s product for a group\'s buyer, as every product card', () => {
    const sections = [sitePageSection(photo([spot(1, 1, card('plate', 'بشقاب')), spot(2, 2, card('bowl', 'کاسه'))]))!];
    expect(showsProducts(sections)).toBe(true);
    const buyer: GroupPrices = { group: 'shops', title: 'فروشگاه‌ها', prices: new Map([['plate', { price: '900000', compareAtPrice: null, discountPercent: null, saleEndsOn: null }]]) };
    const [priced] = groupPricedSections(sections, buyer);
    const spots = priced.kind === 'shopPhoto' ? priced.spots : [];
    expect(spots.map(s => [s.product.retailPrice, 'notForGroup' in s.product])).toEqual([['900000', false], ['1200000', true]]);
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PageSections, { sections: [priced], shipping: null, header: null, keepHeader: true })));
    expect(html).toContain('data-not-for-group');
    expect(html).toContain('data-group-price');
  });
});
