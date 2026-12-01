// Site design piece 16 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.12): a «ردیف محصولات» with a label on its cards
// («پرفروش» on a bestsellers row), above the sale label in the same corner; a row from an ERP before the piece has none.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { sitePageSection } from '../app/lib/pages';
import { PageSections } from '../app/components/PageSections';

const card = (slug: string, name: string, over: Record<string, unknown> = {}) => ({
  slug, name, retailPrice: '1200000', cover: null, stock: { status: 'in_stock' }, compareAtPrice: null, discountPercent: null, ...over,
});
const row = (over: Record<string, unknown> = {}) => ({
  kind: 'products', background: 'white', title: 'پرفروش‌های ماه', collection: '', products: [card('plate', 'بشقاب'), card('bowl', 'کاسه', { compareAtPrice: '1500000', discountPercent: 20 })], ...over,
});
const draw = (raw: unknown[]) => {
  const sections = raw.flatMap(part => sitePageSection(part) ?? []);
  const Stub = createRoutesStub([{ path: '/', Component: () => createElement(PageSections, { sections, shipping: null, header: null, keepHeader: true }) }]);
  return renderToStaticMarkup(createElement(Stub, { initialEntries: ['/'] }));
};

describe('the label of a row of products on the site', () => {
  it('keeps one line of it, no longer than the ERP allows, and none from an older ERP', () => {
    const read = (over: Record<string, unknown>) => { const part = sitePageSection(row(over)); return part?.kind === 'products' ? part.badge : null; };
    expect(read({ badge: '  پر\nفروش  ' })).toBe('پر فروش');
    expect(read({ badge: 'پ'.repeat(40) })).toHaveLength(20);
    expect(read({})).toBe('');
    expect(read({ badge: 7 })).toBe('');
    // only characters that draw nothing: no empty label on the cards
    expect(read({ badge: '\u200c\u200b ' })).toBe('');
  });

  it('draws it on every card of the row, above the sale label in the same corner, and nothing more without it', () => {
    const html = draw([row({ badge: 'پرفروش' })]);
    expect(html.match(/<div class="absolute inset-x-2 bottom-2 flex flex-col items-start gap-1"><span data-row-badge="true" class="[^"]*">پرفروش<\/span>/g)).toHaveLength(2);
    // the sale's own label under it, in the same stack
    expect(html).toMatch(/data-row-badge="true"[^>]*>پرفروش<\/span><span data-discount="true"/);
    const plain = draw([row()]);
    expect(plain).not.toContain('data-row-badge');
    expect(plain).toMatch(/data-discount="true" class="[^"]*absolute bottom-2 start-2/);
  });
});
