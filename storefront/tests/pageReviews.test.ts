// Site design piece 18 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.14): «نظر خریداران» as a part of a page. What the
// site keeps of it (two to six reviews, each whole, by a product address it can trust) and how it draws them.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { describe, expect, it } from 'vitest';
import { sitePageSection } from '../app/lib/pages';
import { PageSections } from '../app/components/PageSections';

const review = (n: number, over: Record<string, unknown> = {}) => ({
  name: `سارا${n}`, stars: 1 + (n % 5), text: `نوشتهٔ خریدار ${n}`, day: '2026-11-30', product: { slug: `vase-${n}`, name: `گلدان ${n}` }, ...over,
});
const part = (reviews: unknown[], over: Record<string, unknown> = {}) => ({ kind: 'reviews', background: 'white', title: 'خریداران چه گفته‌اند', reviews, ...over });
const draw = (raw: unknown[]) => {
  const sections = raw.flatMap(entry => sitePageSection(entry) ?? []);
  const Stub = createRoutesStub([{ path: '/', Component: () => createElement(PageSections, { sections, shipping: null, header: null, keepHeader: true }) }]);
  return renderToStaticMarkup(createElement(Stub, { initialEntries: ['/'] }));
};

describe('a buyers\' reviews part on the site', () => {
  it('keeps up to six whole reviews, each with its name, stars, text, day and product', () => {
    const kept = sitePageSection(part([1, 2, 3, 4, 5, 6, 7].map(n => review(n))));
    expect(kept?.kind).toBe('reviews');
    const reviews = kept?.kind === 'reviews' ? kept.reviews : [];
    expect(reviews).toHaveLength(6);
    expect(reviews[0]).toEqual({ name: 'سارا1', stars: 2, text: 'نوشتهٔ خریدار 1', day: '2026-11-30', product: { slug: 'vase-1', name: 'گلدان 1' } });
    // a name and a product name on one line; a day not of the right shape is no day
    const odd = sitePageSection(part([review(1, { name: ' سارا\n ', day: 'دیروز', product: { slug: 'vase-1', name: 'گلدان\n آبی' } }), review(2)]));
    expect(odd?.kind === 'reviews' ? odd.reviews[0] : null).toMatchObject({ name: 'سارا', day: '', product: { name: 'گلدان آبی' } });
    // a text is cut at the ERP's thousand characters, not in the middle of an emoji (two halves each)
    const emoji = sitePageSection(part([review(1, { text: '🌸'.repeat(1000) }), review(2)]));
    expect(emoji?.kind === 'reviews' ? [...emoji.reviews[0].text].length : 0).toBe(1000);
  });

  it('leaves out a review it cannot trust, and the part with fewer than two left', () => {
    for (const bad of [
      review(9, { stars: 0 }), review(9, { stars: 6 }), review(9, { stars: 4.5 }), review(9, { stars: '5' }), review(9, { text: '  ' }), review(9, { name: '' }),
      review(9, { product: { slug: '../admin', name: 'x' } }), review(9, { product: { slug: 'https://example.com', name: 'x' } }), review(9, { product: { slug: 'Vase', name: 'x' } }),
      review(9, { product: { slug: 'vase-9', name: '' } }), review(9, { product: null }), 'نظر',
    ]) {
      const kept = sitePageSection(part([review(1), review(2), bad]));
      expect(kept?.kind === 'reviews' ? kept.reviews.length : -1).toBe(2);
    }
    expect(sitePageSection(part([review(1)]))).toBeNull();
    expect(sitePageSection(part([review(1), review(2, { stars: 9 })]))).toBeNull();
    expect(sitePageSection(part('نظر' as never))).toBeNull();
  });

  it('draws each review as a card with its stars, the text as text, the first name with «خریدار» and a link to the product\'s reviews', () => {
    const html = draw([part([review(1, { text: '<b>عالی</b>\nبود' }), review(2)])]);
    expect(html).toMatch(/<h2[^>]*>خریداران چه گفته‌اند<\/h2>/);
    expect((html.match(/<blockquote/g) ?? []).length).toBe(2);
    expect(html).toContain('&lt;b&gt;عالی&lt;/b&gt;');
    expect(html).not.toContain('<b>عالی');
    expect(html).toContain('aria-label="۲ ستاره از ۵"');
    expect(html).toContain('سارا1');
    expect(html).toContain('>خریدار<');
    expect(html).toContain('href="/p/vase-1#reviews"');
    expect(html).toContain('دربارهٔ گلدان 1');
    expect(html).toContain('line-clamp-6');
    // on a navy ground the cards stay white, as product cards do
    const deep = draw([part([review(1), review(2)], { background: 'dark' })]);
    expect(deep).toContain('data-tone="deep"');
    expect(deep).toMatch(/<li class="[^"]*bg-card[^"]*border-transparent/);
  });
});
