// v12 phase 12b (start plan V12_SITE_NEXT_START_PLAN.md §9.3): «اشتراک» on a product, a «صفحهٔ ویژه» and a news item, as
// a browser gets the pages from the server without JavaScript (WhatsApp, Telegram and the link to copy by hand), and the
// share event told to the statistics service. Run `npm run build` first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { shareUrl, telegramShareLink, tellShare, whatsappShareLink } from '../app/lib/share';

const PORT = 3984;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

const NEWS = [{
  slug: 'yalda-night', title: 'شب یلدا در گالری', summary: '', date: '2026-12-20', cover: null, updatedAt: '2026-12-20T08:00:00.000Z',
  seoTitle: '', seoDescription: '', sections: [],
}];

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_NEWS: JSON.stringify({ enabled: true, pageSize: 10, items: NEWS }) },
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

afterAll(() => {
  mock?.kill();
});

const html = async (pathname: string) => {
  const res = await handle(new Request(`http://localhost${pathname}?utm_source=x#top`));
  expect(res.status, pathname).toBe(200);
  return res.text();
};
const shareBox = (page: string, kind: string) => new RegExp(`<details[^>]*data-share="${kind}"[^>]*>[^]*?</details>`).exec(page)?.[0] ?? '';
const amp = (href: string) => href.replace(/&/g, '&amp;');

describe('the share links', () => {
  it('share the page\'s own clean address, the title and the link, and nothing else', () => {
    expect(shareUrl('https://shop.example/', '/p/a?utm_source=x#top')).toBe('https://shop.example/p/a');
    expect(whatsappShareLink('گردنبند', 'https://shop.example/p/a')).toBe(`https://wa.me/?text=${encodeURIComponent('گردنبند\nhttps://shop.example/p/a')}`);
    expect(telegramShareLink('گردنبند & دستبند', 'https://shop.example/p/a?x=1'))
      .toBe(`https://t.me/share/url?url=${encodeURIComponent('https://shop.example/p/a?x=1')}&text=${encodeURIComponent('گردنبند & دستبند')}`);
  });

  it('tell GA4 and Matomo of a share with its way, what it is and its id, and nothing where no service ran', () => {
    const gtag = vi.fn();
    const queue: unknown[] = [];
    tellShare({ gtag, _paq: queue }, 'whatsapp', 'product', 'SAMPLE-1');
    expect(gtag).toHaveBeenCalledWith('event', 'share', { method: 'whatsapp', content_type: 'product', item_id: 'SAMPLE-1' });
    expect(queue).toEqual([['trackEvent', 'share', 'whatsapp', 'product:SAMPLE-1']]);
    expect(() => tellShare({}, 'copy', 'news', 'yalda-night')).not.toThrow();
  });
});

describe('«اشتراک» on the pages', () => {
  const cases: Array<[string, string, string, string]> = [
    ['/p/tile-necklace-sample', 'product', 'گردنبند کاشی نمونه', 'https://shop.example/p/tile-necklace-sample'],
    ['/campaigns/yalda', 'campaign', 'یلدا با پاپیتال', 'https://shop.example/campaigns/yalda'],
    ['/news/yalda-night', 'news', 'شب یلدا در گالری', 'https://shop.example/news/yalda-night'],
  ];
  it('a site without its own address set (a test server) draws no share list before the script', async () => {
    const saved = process.env.STOREFRONT_SITE_URL;
    process.env.STOREFRONT_SITE_URL = '';
    try {
      expect(await html('/p/tile-necklace-sample')).not.toContain('data-share=');
    } finally {
      process.env.STOREFRONT_SITE_URL = saved;
    }
  });

  for (const [pathname, kind, title, url] of cases) {
    it(`a ${kind} page offers WhatsApp, Telegram and its own address to copy, without a script`, async () => {
      const box = shareBox(await html(pathname), kind);
      expect(box).toContain('اشتراک');
      expect(box).toContain(`value="${url}"`);
      expect(box).toContain('target="_blank" rel="noopener noreferrer"');
      expect(box).toContain(`href="${amp(whatsappShareLink(title, url))}"`);
      expect(box).toContain(`href="${amp(telegramShareLink(title, url))}"`);
      // «کپی پیوند» needs the page's script, so a page without it does not offer it; nothing is loaded from outside
      expect(box).not.toContain('کپی پیوند');
      expect(box).not.toContain('<script');
      expect(box).not.toContain('utm_source');
    });
  }
});
