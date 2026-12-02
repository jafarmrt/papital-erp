// Site design piece 7 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §4.7): a product card's second photo, laid over the
// cover and seen only while a pointer is on the card; a card with one photo keeps its small zoom.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { StorefrontProductCard } from '@erp/storefront/storefrontContracts';
import { ProductCard } from '../app/components/ProductCard';
import { siteProductCard } from '../app/lib/pages';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const image = (sha256: string, alt = 'گردنبند کاشی') => ({ sha256, width: 1280, height: 1600, alt, isCover: sha256 === A });
const card = (over: Partial<StorefrontProductCard> = {}): StorefrontProductCard => ({
  slug: 'tile-necklace', sku: 'N-1', name: 'گردنبند کاشی', category: 'گردنبند', collections: [], retailPrice: '25000000',
  compareAtPrice: null, discountPercent: null, saleEndsOn: null, stock: { status: 'in_stock', quantity: null }, cover: image(A), hover: image(B), ...over,
});
const draw = (product: StorefrontProductCard) => {
  const Stub = createRoutesStub([{ path: '/', Component: () => createElement(ProductCard, { product }) }]);
  return renderToStaticMarkup(createElement(Stub, { initialEntries: ['/'] }));
};
const imgs = (html: string) => html.match(/<img[^>]*>/g) ?? [];

describe('a product card with a second photo', () => {
  it('lays the second photo over the cover, hidden until a pointer is on the card, not laid out on a phone, lazy and silent to a screen reader', () => {
    const tags = imgs(draw(card()));
    expect(tags).toHaveLength(2);
    expect(tags[0]).toContain(`/media/${A}`);
    expect(tags[0]).toContain('alt="گردنبند کاشی"');
    // the cover does not zoom under the second photo
    expect(tags[0]).not.toContain('group-hover:scale');
    const over = tags[1];
    expect(over).toContain(`/media/${B}`);
    expect(over).toContain('alt=""');
    expect(over).toContain('loading="lazy"');
    expect(over).toContain('data-card-hover');
    expect(over).toMatch(/class="[^"]*absolute inset-0[^"]*opacity-0[^"]*group-hover:opacity-100/);
    // not laid out on a device that does not hover, so a phone never fetches a photo it would never show
    expect(over).toMatch(/class="[^"]*\bhidden\b[^"]*\[@media\(hover:hover\)\]:block/);
  });

  it('keeps one photo and its zoom with no second photo, no cover, or the cover named twice', () => {
    for (const product of [card({ hover: null }), card({ cover: null }), card({ hover: image(A) }), { ...card(), hover: undefined } as unknown as StorefrontProductCard]) {
      const tags = imgs(draw(product));
      expect(tags.length).toBeLessThanOrEqual(1);
      expect(tags.join('')).not.toContain('data-card-hover');
    }
    expect(imgs(draw(card({ hover: null })))[0]).toContain('group-hover:scale-[1.03]');
  });

  it('keeps the second photo of a card a page sends, by its file key alone', () => {
    expect(siteProductCard(card())?.hover).toEqual({ sha256: B, width: 1280, height: 1600, alt: '', isCover: false });
    expect(siteProductCard({ ...card(), hover: undefined })?.hover).toBeNull();
    expect(siteProductCard({ ...card(), hover: { sha256: 'https://example.com/a.webp' } })?.hover).toBeNull();
  });
});
