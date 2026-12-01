// Site design piece 6 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §4.6): «دسته‌ها» as tiles with a photo, the home
// page's own tile, for the categories and the collections, against the mock Storefront API (run `npm run build` first).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3962;
const KEY = 'test-key-not-a-secret';
const NECKLACE = '5a5a5a';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const words = [{
    slug: 'fixed-categories', kind: 'fixed', title: 'دسته‌بندی زیورها', noindex: false, updatedAt: '2026-11-23T08:00:00.000Z', seoTitle: '', seoDescription: '', shareImage: null,
    sections: [{ kind: 'text', background: 'white', doc: { type: 'doc', content: [p('متن بالای دسته‌ها، نوشتهٔ فروشگاه')] } }],
  }];
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_PAGES: JSON.stringify(words) }, stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `http://127.0.0.1:${PORT}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  process.env.STOREFRONT_SITE_URL = 'https://shop.example';
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler(build, 'production');
});

afterAll(() => {
  mock?.kill();
});

const tiles = (html: string, sectionId: string) => {
  const section = new RegExp(`<section[^>]*aria-labelledby="${sectionId}"[\\s\\S]*?</section>`).exec(html)?.[0] ?? '';
  return [...section.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, tile]) => ({
    href: decodeURIComponent(/href="([^"]*)"/.exec(tile)?.[1] ?? ''),
    name: /<span class="font-bold[^"]*">([^<]*)<\/span>/.exec(tile)?.[1] ?? '',
    count: /<span class="text-sm[^"]*">([^<]*)<\/span>/.exec(tile)?.[1] ?? '',
    image: /<img[^>]*src="([^"]*)"/.exec(tile)?.[1] ?? '',
    alt: /<img[^>]*alt="([^"]*)"/.exec(tile)?.[1] ?? null,
    empty: /<div class="h-full bg-card" aria-hidden="true">/.test(tile),
  }));
};

describe('the page «دسته‌ها»', () => {
  it('draws every category and collection as the home page\'s tile, with the cover of its first product or an empty frame', async () => {
    const res = await handle(new Request('http://localhost/categories'));
    expect(res.status).toBe(200);
    const html = await res.text();
    // the owner's words stay above the tiles
    expect(html).toContain('دسته‌بندی زیورها');
    expect(html).toContain('متن بالای دسته‌ها، نوشتهٔ فروشگاه');
    expect(html).toMatch(/<a [^>]*href="\/products"[^>]*>همهٔ محصولات<\/a>/);
    const categories = tiles(html, 'categories-title');
    expect(categories.map(t => t.name).sort()).toEqual(['ست هدیه', 'گردنبند', 'گوشواره'].sort());
    const necklace = categories.find(t => t.name === 'گردنبند');
    expect(necklace).toMatchObject({ href: '/categories/گردنبند', count: '۱ محصول', empty: false });
    expect(necklace?.image).toContain(NECKLACE);
    // the name and count name the link; the photo says nothing more
    expect(necklace?.alt).toBe('');
    // a category whose product has no photo: an empty white frame, still a link with its count
    expect(categories.find(t => t.name === 'گوشواره')).toMatchObject({ href: '/categories/گوشواره', count: '۱ محصول', image: '', empty: true });
    const collections = tiles(html, 'collections-title');
    expect(collections.find(t => t.name === 'نمونه‌الف')).toMatchObject({ href: '/collections/نمونه‌الف', count: '۲ محصول', empty: false });
    expect(collections.find(t => t.name === 'نمونه‌الف')?.image).toContain(NECKLACE);
    expect(collections.find(t => t.name === 'نمونه‌ب')).toMatchObject({ href: '/collections/نمونه‌ب', empty: true });
    // the page is as wide as the site, two tiles a row on a phone, three from `sm` and four from `lg`
    expect(html).toContain('max-w-7xl');
    expect(html).toContain('grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3');
  });

  it('is the same tile the home page draws in «خرید بر اساس دسته»', async () => {
    const card = (html: string, part: RegExp) => {
      const section = new RegExp(`<section[^>]*${part.source}[\\s\\S]*?</section>`).exec(html)?.[0] ?? '';
      return /<a[^>]*href="\/categories\/[^"]*"[^>]*>[\s\S]*?<\/a>/.exec(section)?.[0]?.replace(/ (srcSet|sizes|loading|fetchPriority)="[^"]*"/g, '') ?? '';
    };
    const home = card(await (await handle(new Request('http://localhost/'))).text(), /data-home-part="homeCategories"/);
    const page = card(await (await handle(new Request('http://localhost/categories'))).text(), /aria-labelledby="categories-title"/);
    expect(home).toContain('aspect-[4/5]');
    expect(home).toContain('محصول</span>');
    expect(home).toBe(page);
  });
});
