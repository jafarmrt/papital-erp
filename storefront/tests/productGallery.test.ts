// Site design piece 1: the product page's photos. Before this every photo after the first was a large tile of its own,
// half the column wide, so a product with many photos filled the page with large photos. Now one large photo shows at a
// time and the others are a row of small ones, the same whatever their number.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { StorefrontImage } from '@erp/storefront/storefrontContracts';
import { ProductGallery, photoId } from '../app/components/ProductGallery';
import { clampPhoto } from '../app/lib/usePhotoRow';

const photos = (count: number): StorefrontImage[] => Array.from({ length: count }, (_, i) => ({
  sha256: String(i).padStart(64, 'a'), width: 1080, height: 1350, alt: `گوشواره، تصویر ${i + 1}`, isCover: i === 0,
}));
const gallery = (count: number) => renderToStaticMarkup(createElement(ProductGallery, { images: photos(count) }));
const classesOf = (html: string, tag: string) => [...html.matchAll(new RegExp(`<${tag} [^>]*class="([^"]*)"`, 'g'))].map(match => match[1].split(' '));
const part = (html: string, from: string, to: string) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)));

describe('the product page\'s photo gallery', () => {
  it('draws every large photo one photo wide, none as a tile beside another, whatever their number', () => {
    for (const count of [2, 5, 12]) {
      const html = gallery(count);
      const large = part(html, '<ul class="scrollbar-none flex snap-x', '</ul>');
      const slides = classesOf(large, 'li');
      expect(slides, String(count)).toHaveLength(count);
      for (const slide of slides) expect(slide).toEqual(expect.arrayContaining(['w-full', 'shrink-0', 'snap-center']));
      // the row is a strip on a wide screen too: no grid of photos under the first one
      expect(large).not.toMatch(/\blg:grid\b|\blg:grid-cols-2\b|\blg:col-span-2\b/);
      // each in a white frame with a hairline; only the first is loaded early
      expect(large.match(/<div class="overflow-hidden rounded-surface border border-border bg-card"><img /g)).toHaveLength(count);
      expect(large.match(/loading="eager"/g)).toHaveLength(1);
    }
  });

  it('lists the photos as a row of small links under the large one, the first marked as shown', () => {
    const html = gallery(5);
    const small = part(html, '<ul aria-label="همهٔ تصویرها"', '</ul>');
    const links = [...small.matchAll(/<a href="#([^"]*)" aria-label="([^"]*)"( aria-current="true")?/g)];
    expect(links.map(link => link[1])).toEqual([0, 1, 2, 3, 4].map(photoId));
    expect(links.map(link => link[2])).toEqual(['تصویر ۱ از ۵', 'تصویر ۲ از ۵', 'تصویر ۳ از ۵', 'تصویر ۴ از ۵', 'تصویر ۵ از ۵']);
    expect(links.map(link => Boolean(link[3]))).toEqual([true, false, false, false, false]);
    // every link leads to a large photo that is on the page, so it works before the script has loaded
    for (const link of links) expect(html).toContain(`<li id="${link[1]}" data-photo=`);
    // small on a phone (56px, one row that scrolls) and on a wide screen (eight to a row), and the small copy repeats no description
    expect(classesOf(html, 'ul')[1]).toEqual(expect.arrayContaining(['flex', 'overflow-x-auto', 'lg:grid', 'lg:grid-cols-8']));
    for (const item of classesOf(small, 'li')) expect(item).toEqual(expect.arrayContaining(['w-14', 'shrink-0', 'lg:w-auto']));
    expect(small.match(/<img /g)).toHaveLength(5);
    expect(small.match(/alt=""/g)).toHaveLength(5);
    expect(small).toMatch(/sizes="80px"/);
    // the chosen one is framed in navy, the others in the hairline; barely rounded, never a pill
    const frames = classesOf(small, 'a');
    expect(frames[0]).toEqual(expect.arrayContaining(['rounded-control', 'border-primary', 'ring-primary']));
    for (const frame of frames.slice(1)) expect(frame).toEqual(expect.arrayContaining(['rounded-control', 'border-border']));
  });

  it('draws the arrows, the count and the full-screen view only once the script has loaded, so nothing on the page is a dead control', () => {
    for (const count of [1, 5]) {
      const html = gallery(count);
      expect(html).not.toMatch(/<button/);
      expect(html).not.toContain('data-photo-count');
      // design piece 3: without the script a photo is a photo, not a button, and no full-screen view is on the page
      expect(html).not.toContain('بزرگ‌نمایی تصویر');
      expect(html).not.toMatch(/<dialog/);
    }
  });

  it('stops the arrows at the first and the last photo (design piece 3 shares the row)', () => {
    expect(clampPhoto(-1, 5)).toBe(0);
    expect(clampPhoto(5, 5)).toBe(4);
    expect(clampPhoto(2, 5)).toBe(2);
    expect(clampPhoto(3, 0)).toBe(0);
  });

  it('shows one photo alone, with no row of small photos and no address of its own', () => {
    const html = gallery(1);
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).not.toContain('همهٔ تصویرها');
    expect(html).not.toMatch(/<a |<button| id="photo-/);
  });

  it('shows a product with no photo yet as one empty white frame, as its card does', () => {
    const html = gallery(0);
    expect(html).toMatch(/<section aria-label="تصویرهای محصول"[^>]*><div class="relative"><ul [^>]*><li aria-hidden="true" [^>]*><div class="overflow-hidden rounded-surface border border-border bg-card"><div class="aspect-\[4\/5\] bg-card ?" aria-hidden="true"><\/div><\/div><\/li><\/ul><\/div><\/section>/);
  });
});
