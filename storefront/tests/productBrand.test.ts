// Brand redesign, piece F: the product card, the product list and the product page in the brand book's colours and
// shapes. Photos sit in white frames, the filter chips are barely rounded (no pill), the «٪ تخفیف» label is the mid blue
// (a small label, as the brand book allows), the price before stays in the second ink (struck through, so it never reads
// as a link in the mid blue), and no label or price on a card is set under 14px. Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3955;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_CAMPAIGNS: '0' },
    stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `http://127.0.0.1:${PORT}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler(build, 'production');
});

afterAll(() => {
  mock?.kill();
});

const main = async (address: string) => {
  const html = await (await handle(new Request(`http://localhost${address}`))).text();
  return html.slice(html.indexOf('<main'), html.indexOf('</main>'));
};
const classes = (html: string) => [...html.matchAll(/class="([^"]*)"/g)].map(match => match[1].split(' '));
const cardOf = (html: string, slug: string) => {
  const at = html.indexOf(`href="/p/${slug}"`);
  expect(at, slug).toBeGreaterThan(-1);
  const start = html.lastIndexOf('<article', at);
  return html.slice(start, html.indexOf('</article>', at));
};

describe('the product list, the cards and the product page in the brand book', () => {
  const pages = ['/products', `/categories/${encodeURIComponent('گوشواره')}`, `/collections/${encodeURIComponent('نمونه‌الف')}`, '/p/tile-earrings-sample', '/p/tile-necklace-sample', '/categories', '/search'];

  it('draw no pill, no black, white or grey utility colour and no text under 14px in the main part', async () => {
    for (const address of pages) {
      const page = await main(address);
      // a page that was drawn, not an error page
      expect(page, address).toMatch(/<h1 /);
      if (address !== '/categories' && address !== '/search') expect(page, address).toContain('<article');
      expect(page, address).not.toMatch(/\brounded-(?:full|xl|2xl|3xl|\[)/);
      expect(page, address).not.toMatch(/\b(?:bg|text|from|via|to|border|ring|outline|fill|stroke|divide)-(?:black|white|\[#|(?:neutral|gray|slate|zinc|stone)-\d+)/);
      expect(page, address).not.toMatch(/\btext-(?:xs\b|\[(?:\d|1[0-3])px\])/);
    }
  });

  it('sets the filter chips barely rounded, the chosen one navy and the others with a hairline that turns mid blue', async () => {
    const page = await main('/products');
    const chips = /<ul [^>]*aria-label="دسته‌ها"[^>]*>([^]*?)<\/ul>/.exec(page)?.[1] ?? '';
    const links = classes(chips);
    expect(links.length).toBeGreaterThan(1);
    for (const chip of links) expect(chip).toContain('rounded-control');
    const [chosen, ...others] = links;
    expect(chosen).toEqual(expect.arrayContaining(['bg-primary', 'text-primary-foreground']));
    for (const chip of others) expect(chip).toEqual(expect.arrayContaining(['border-border', 'bg-card', 'hover:border-brand']));
    // the strip keeps room for a chip's focus ring at its ends
    expect(page).toMatch(/<ul class="[^"]*\bpx-1\b[^"]*\bpy-1\b[^"]*" aria-label="دسته‌ها"[^>]*>/);
    // on a category page the chosen chip is that category
    const category = await main(`/categories/${encodeURIComponent('گوشواره')}`);
    const chosen2 = /<a class="([^"]*)" href="\/categories\/%DA%AF%D9%88%D8%B4%D9%88%D8%A7%D8%B1%D9%87"/.exec(/<ul [^>]*aria-label="دسته‌ها"[^>]*>([^]*?)<\/ul>/.exec(category)?.[1] ?? '')?.[1].split(' ') ?? [];
    expect(chosen2).toEqual(expect.arrayContaining(['rounded-control', 'bg-primary']));
  });

  it('sets the search page\'s category links in the same barely rounded shape', async () => {
    const page = await main('/search');
    const links = classes(/<section [^>]*aria-label="دسته‌ها"[^>]*>([^]*?)<\/section>/.exec(page)?.[1] ?? '').filter(c => c.includes('inline-flex'));
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link).toEqual(expect.arrayContaining(['rounded-control', 'border-border', 'hover:border-brand']));
  });

  it('frames each photo on a tile-white card with a hairline, gives the sale label lacquer red and keeps the price before in the second ink', async () => {
    const page = await main('/products');
    const card = cardOf(page, 'tile-earrings-sample');
    expect(card).toMatch(/<div class="relative overflow-hidden rounded-surface border border-border bg-card">/);
    // the sale label: a small lacquer-red label in milk-white words (brand book 3.3; the pair's contrast is in brandTheme.test.ts)
    const label = /<span data-discount="true" class="([^"]*)">/.exec(card)?.[1].split(' ') ?? [];
    expect(label).toEqual(expect.arrayContaining(['rounded-control', 'bg-sale', 'text-sale-foreground', 'text-sm']));
    // the price before: struck through in the second ink, 14px, never the lapis of a link (the second ink on a white
    // card and on the page is in brandTheme.test.ts)
    const was = /<span data-was-price="true" class="([^"]*)">/.exec(card)?.[1].split(' ') ?? [];
    expect(was).toEqual(expect.arrayContaining(['text-muted-foreground', 'text-sm']));
    expect(was).not.toContain('text-brand');
    // the stock label on a card is 14px too
    const stock = cardOf(page, 'gift-set-sample');
    expect(stock).toMatch(/<span class="inline-flex items-center rounded-control border [^"]*\btext-sm\b[^"]*">ناموجود<\/span>/);
  });

  it('sets the product page in the same shapes: white photo frames, a navy call to action and the labels at 14px', async () => {
    const page = await main('/p/tile-earrings-sample');
    expect(page).toMatch(/<h1 class="[^"]*\btext-2xl\b/);
    // a product with photos shows each in a white frame with a hairline
    expect(await main('/p/tile-necklace-sample')).toMatch(/<li [^>]*><div class="overflow-hidden rounded-surface border border-border bg-card"><img /);
    expect(page).toMatch(/<button type="submit"[^>]*class="[^"]*\brounded-control\b[^"]*\bbg-primary\b[^"]*\btext-primary-foreground\b/);
    expect(page).toMatch(/<span data-discount="true" class="[^"]*\btext-sm\b/);
    expect(page).toMatch(/<span class="inline-flex items-center rounded-control border [^"]*\btext-sm\b[^"]*">تعداد کم/);
    // a product with no photo yet: one empty white frame, as its card shows
    expect(page).toMatch(/<section aria-label="تصویرهای محصول"[^>]*><div class="relative"><ul [^>]*><li aria-hidden="true" [^>]*><div class="overflow-hidden rounded-surface border border-border bg-card"><div class="aspect-\[4\/5\] bg-card ?" aria-hidden="true"><\/div><\/div><\/li><\/ul>/);
  });
});
