// Site design piece 15 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.11): a collection's own page, rendered on the
// server from the mock Storefront API: the large head with its phone crop, «عکس میان محصولات» after the fourth card,
// «بخش‌های زیر محصولات» and «کالکشن‌های دیگر», only on the first page with no filter, search or category; a collection
// the ERP has no page for (an ERP not yet updated) keeps its plain head. Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { siteCollectionPage } from '../app/lib/collections';

const PORT = 3991;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;
let fixtures = '';

const SHA = (letter: string) => letter.repeat(64);
const image = (letter: string, alt = '', width = 2000, height = 860) => ({ sha256: SHA(letter), width, height, alt, thumb: true });
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const MAIN = 'نمونه‌الف';
const OTHER = 'نمونه‌ب';
const SHORT = 'کوتاه';
const PAGE = {
  name: MAIN, intro: 'نقش این کالکشن از کاشی آمده است.\n\nبند دوم دربارهٔ ساخت.', image: image('d', 'کاشی هفت‌رنگ'), moreHref: '/pages/about-tiles',
  headerStyle: 'large', mobileImage: image('f', 'برش گوشی', 1080, 1350), gridImage: image('a', 'دست سازنده', 1600, 900), gridCaption: 'هر قطعه با دست',
  parts: [{ kind: 'text', background: 'cream', doc: doc('داستان کالکشن کاشی') }],
  others: [{ name: OTHER, image: image('b') }, { name: SHORT, image: image('c') }],
  // fields the ERP never sends: the site must not draw or keep them
  id: 7, partsPageId: 12,
};
// a collection of fewer than five products: its photo among the products is not drawn
const SHORT_PAGE = { ...PAGE, name: SHORT, intro: '', headerStyle: 'small', others: [] };
// the edge of «عکس میان محصولات»: four products (no photo, nothing would follow it) and five (one card after it)
const FOUR = 'چهارتایی';
const FIVE = 'پنج‌تایی';
// the ERP fails on this one, and answers for another name on that one: the site keeps the collection's words alone
const FAILING = 'ناپایدار';
const BENT = 'کج';
const WORDS = [
  { name: MAIN, intro: 'متن فهرست کالکشن الف.', image: null, moreHref: '' },
  { name: FAILING, intro: 'متن کالکشن ناپایدار.', image: null, moreHref: '' },
  { name: BENT, intro: 'متن کالکشن کج.', image: null, moreHref: '' },
];

beforeAll(async () => {
  // the sample shop with six products in one collection, so the photo among the products has cards after it
  const sample = path.join(import.meta.dirname, '../mock/sample');
  fixtures = await mkdtemp(path.join(os.tmpdir(), 'collection-page-'));
  for (const name of ['campaigns.json', 'redirects.json', 'settings.json', 'brand.json']) await copyFile(path.join(sample, name), path.join(fixtures, name));
  const { products } = JSON.parse(await readFile(path.join(sample, 'catalog.json'), 'utf8')) as { products: Array<Record<string, unknown>> };
  const more = [1, 2, 3, 4].map(n => ({ ...products[0], itemId: 100 + n, slug: `tile-more-${n}`, sku: `MORE-${n}`, name: `گردنبند بیشتر ${n}`, transferCode: `10${n}` }));
  const short = { ...products[0], itemId: 200, slug: 'short-one', sku: 'SHORT-1', name: 'تنها کالای کوتاه', collections: [SHORT], transferCode: '200' };
  const of = (collection: string, count: number, from: number) => Array.from({ length: count }, (_, i) => ({
    ...products[0], itemId: from + i, slug: `edge-${from + i}`, sku: `EDGE-${from + i}`, name: `کالای مرز ${from + i}`, collections: [collection], transferCode: String(from + i),
  }));
  const edges = [...of(FOUR, 4, 300), ...of(FIVE, 5, 400), ...of(FAILING, 1, 500), ...of(BENT, 1, 600)];
  await writeFile(path.join(fixtures, 'catalog.json'), JSON.stringify({ products: [...products, ...more, short, ...edges] }));
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, FIXTURE_DIR: fixtures, MOCK_COLLECTIONS: JSON.stringify(WORDS),
      MOCK_COLLECTION_PAGES: JSON.stringify({
        [MAIN]: PAGE, [SHORT]: SHORT_PAGE, [FOUR]: { ...SHORT_PAGE, name: FOUR }, [FIVE]: { ...SHORT_PAGE, name: FIVE }, [FAILING]: 'fail', [BENT]: { ...PAGE, name: MAIN },
      }),
    },
    stdio: 'pipe',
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

afterAll(async () => {
  mock?.kill();
  if (fixtures) await rm(fixtures, { recursive: true, force: true });
});

const page = async (pathname: string) => {
  const res = await handle(new Request(`http://localhost${pathname}`));
  return { status: res.status, html: await res.text() };
};
const at = (name: string, query = '') => `/collections/${encodeURIComponent(name)}${query}`;

describe('the answer of the ERP for a collection page', () => {
  it('keeps only what the site draws, for the collection asked for', () => {
    const read = siteCollectionPage(PAGE, MAIN);
    expect(read).toMatchObject({ name: MAIN, headerStyle: 'large', gridCaption: 'هر قطعه با دست' });
    expect(read?.mobileImage?.sha256).toBe(SHA('f'));
    expect(read?.gridImage?.alt).toBe('دست سازنده');
    expect(read?.parts.map(part => part.kind)).toEqual(['text']);
    expect(read?.others.map(other => other.name)).toEqual([OTHER, SHORT]);
    expect(JSON.stringify(read)).not.toMatch(/"id"|partsPageId/);
    // an answer for another name, or no answer, is no page
    expect(siteCollectionPage(PAGE, OTHER)).toBeNull();
    expect(siteCollectionPage(null, MAIN)).toBeNull();
  });

  it('draws the simple head without an image, and drops the phone crop with it', () => {
    const read = siteCollectionPage({ ...PAGE, image: null }, MAIN);
    expect([read?.headerStyle, read?.mobileImage]).toEqual(['small', null]);
    expect(siteCollectionPage({ ...PAGE, headerStyle: 'huge' }, MAIN)?.headerStyle).toBe('large');
  });

  it('keeps a line only with its photo, no longer than 80, and four other collections at most, each once and not this one', () => {
    expect(siteCollectionPage({ ...PAGE, gridImage: null }, MAIN)?.gridCaption).toBe('');
    expect(siteCollectionPage({ ...PAGE, gridCaption: 'ب'.repeat(100) }, MAIN)?.gridCaption).toHaveLength(80);
    const many = ['یک', 'دو', 'دو', MAIN, 'سه', 'چهار', 'پنج'].map(name => ({ name, image: image('b') }));
    expect(siteCollectionPage({ ...PAGE, others: [...many, { name: 'بی عکس', image: null }] }, MAIN)?.others.map(o => o.name)).toEqual(['یک', 'دو', 'سه', 'چهار']);
  });
});

describe('a collection page on the site', () => {
  it('opens with the large head: one h1 on a card over the image, the phone crop for a phone, and the other paragraphs under it', async () => {
    const { status, html } = await page(at(MAIN));
    expect(status).toBe(200);
    expect(html.match(/<h1/g)).toHaveLength(1);
    const head = html.slice(html.indexOf('data-collection-head="large"'), html.indexOf('</header>', html.indexOf('data-collection-head="large"')));
    expect(head).toMatch(/<source media="\(max-width: 39\.99rem\)" srcSet="\/media\/f{64}-thumb\.webp 400w, \/media\/f{64}\.webp 1080w"/);
    expect(head).toMatch(/<img [^>]*alt="کاشی هفت‌رنگ"/);
    expect(head).toMatch(/<h1[^>]*>کالکشن نمونه‌الف<\/h1>/);
    expect(head).toContain('نقش این کالکشن از کاشی آمده است.');
    expect(head).toMatch(/href="\/pages\/about-tiles"[^>]*>آشنایی بیشتر</);
    // the first paragraph sits on the card, the second under the image
    expect(head.indexOf('بند دوم دربارهٔ ساخت.')).toBeGreaterThan(head.indexOf('آشنایی بیشتر'));
    // the head's image is the one the page hurries for; the cards' images wait their turn
    expect(html.match(/fetchPriority="high"|fetchpriority="high"/gi)).toHaveLength(1);
    expect(head).toMatch(/fetchPriority="high"|fetchpriority="high"/i);
  });

  it('draws the photo among the products after the fourth card, two cards wide, with its line and no link', async () => {
    const { html } = await page(at(MAIN));
    const list = html.slice(html.indexOf('<ul class="grid grid-cols-2 gap-x-3'));
    const cell = list.indexOf('<li class="col-span-2">');
    expect(cell).toBeGreaterThan(0);
    // four cards before it, two after
    expect(list.slice(0, cell).match(/<li>/g)?.length).toBe(4);
    expect(list.slice(cell, list.indexOf('</ul>')).match(/<li>/g)?.length).toBe(2);
    const figure = list.slice(cell, list.indexOf('</li>', cell));
    expect(figure).toContain('data-collection-grid-image');
    expect(figure).toMatch(/alt="دست سازنده"/);
    expect(figure).toMatch(/<figcaption[^>]*>هر قطعه با دست<\/figcaption>/);
    expect(figure).not.toContain('<a ');
  });

  it('draws the block of sections under the products and up to four other collections as tiles', async () => {
    const { html } = await page(at(MAIN));
    expect(html).toContain('داستان کالکشن کاشی');
    expect(html.indexOf('داستان کالکشن کاشی')).toBeGreaterThan(html.indexOf('data-collection-grid-image'));
    const others = html.slice(html.indexOf('data-other-collections'), html.indexOf('</section>', html.indexOf('data-other-collections')));
    expect(others).toMatch(/<h2[^>]*>کالکشن‌های دیگر<\/h2>/);
    expect(others).toContain(`href="${at(OTHER)}"`);
    expect(others).toContain(`href="${at(SHORT)}"`);
    // the link names the collection; its image is not read out again
    expect(others).not.toMatch(/<img [^>]*alt="[^"]+"/);
    expect(html).not.toMatch(/partsPageId|"id":7/);
  });

  it('draws none of the four with a filter, a search, a category or on a later page', async () => {
    for (const query of ['?color=%D8%A2%D8%A8%DB%8C', '?q=%DA%AF%D8%B1%D8%AF%D9%86%D8%A8%D9%86%D8%AF', '?category=%DA%AF%D8%B1%D8%AF%D9%86%D8%A8%D9%86%D8%AF', '?page=2']) {
      const { html } = await page(at(MAIN, query));
      expect(html, query).not.toContain('data-collection-head="large"');
      expect(html, query).not.toContain('data-collection-grid-image');
      expect(html, query).not.toContain('داستان کالکشن کاشی');
      expect(html, query).not.toContain('data-other-collections');
    }
    // a filtered first page keeps the collection's words, as before this piece; a search or a later page does not
    expect((await page(at(MAIN, '?color=%D8%A2%D8%A8%DB%8C'))).html).toContain('متن فهرست کالکشن الف.');
    expect((await page(at(MAIN, '?page=2'))).html).not.toContain('متن فهرست کالکشن الف.');
  });

  it('draws the photo among the products only when a card follows it: not with four products, after the fourth of five', async () => {
    expect((await page(at(FOUR))).html).not.toContain('data-collection-grid-image');
    const { html } = await page(at(FIVE));
    const list = html.slice(html.indexOf('<ul class="grid grid-cols-2 gap-x-3'));
    const cell = list.indexOf('<li class="col-span-2">');
    expect(list.slice(0, cell).match(/<li>/g)?.length).toBe(4);
    expect(list.slice(cell, list.indexOf('</ul>')).match(/<li>/g)?.length).toBe(1);
  });

  it('keeps the words of the collection alone when the ERP fails on its page or answers for another name', async () => {
    for (const [name, words] of [[FAILING, 'متن کالکشن ناپایدار.'], [BENT, 'متن کالکشن کج.']] as const) {
      const { status, html } = await page(at(name));
      expect(status, name).toBe(200);
      expect(html, name).toContain(words);
      expect(html, name).not.toContain('data-collection-head="large"');
      expect(html, name).not.toContain('داستان کالکشن کاشی');
    }
  });

  it('keeps the simple head when the shop asks for it, and no photo among fewer than five products', async () => {
    const { status, html } = await page(at(SHORT));
    expect(status).toBe(200);
    expect(html).not.toContain('data-collection-head="large"');
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).not.toContain('data-collection-grid-image');
    // the block is still drawn
    expect(html).toContain('داستان کالکشن کاشی');
  });

  it('keeps the plain page for a collection the ERP has no page for, as an ERP not yet updated', async () => {
    const { status, html } = await page(at(OTHER));
    expect(status).toBe(200);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).not.toContain('data-collection-head="large"');
    expect(html).not.toContain('data-other-collections');
  });
});
