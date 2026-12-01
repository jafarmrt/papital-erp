// Site design piece 9 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.5): a slider the shop set to «split» (the image
// on one half, the words on the other) and its shortcuts, rendered on the server from the mock Storefront API, and what
// the site keeps of a slider the ERP sends. A slider with no layout is the slider as it always was (home.test.ts).
// Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { siteHomeSections } from '../app/lib/home';

const PORT = 3986;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

const SHA = (letter: string) => letter.repeat(64);
const image = (letter: string, alt: string, width = 1200, height = 1500) => ({ sha256: SHA(letter), width, height, alt, thumb: false });
const HOME = {
  seoTitle: 'زیور کاشی دست‌ساز', seoDescription: 'توضیح', shareImage: null, updatedAt: '2026-12-01T08:00:00.000Z',
  sections: [
    {
      kind: 'slider', layout: 'split',
      slides: [
        { image: image('a', 'گردنبند روی گردن'), mobileImage: image('b', 'گردنبند روی گردن', 800, 1000), kicker: 'تازه از کارگاه', title: 'کالکشن <b>هفت‌رنگ</b>', text: 'متن اسلاید نخست', buttonLabel: 'دیدن کالکشن', href: '/collections/x', external: false },
        { image: image('c', 'گوشواره'), mobileImage: null, kicker: '', title: 'اسلاید دوم', text: '', buttonLabel: '', href: '', external: false },
        // only an image: it takes the whole row
        { image: image('d', 'کارگاه'), mobileImage: null, kicker: '', title: '', text: '', buttonLabel: '', href: '', external: false },
      ],
      shortcuts: [
        { label: 'گردنبند', href: '/categories/%DA%AF%D8%B1%D8%AF%D9%86%D8%A8%D9%86%D8%AF', external: false },
        { label: 'اینستاگرام', href: 'https://example.com/papital', external: true },
        // an address that is no address, an outside one not marked as one, and one with no words: each is left out
        { label: 'بد', href: 'javascript:alert(1)', external: false },
        { label: 'پنهان', href: 'https://evil.example/x', external: false },
        { label: '', href: '/products', external: false },
      ],
    },
    { kind: 'homeCategories', title: 'دسته‌ها' },
  ],
};

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_HOME: JSON.stringify(HOME), MOCK_CAMPAIGNS: '0' },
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

let html = '';
const drawn = () => html.slice(0, html.indexOf('window.__reactRouterContext'));
/** the slider and what follows it up to the next part of the page */
const slider = () => {
  const page = drawn();
  const from = page.indexOf('data-home-part="slider"');
  return page.slice(from, page.indexOf('data-home-part="homeCategories"'));
};

describe('a «split» slider', () => {
  it('marks the layout and writes nothing over the image', async () => {
    const res = await handle(new Request('http://localhost/'));
    expect(res.status).toBe(200);
    html = await res.text();
    const part = slider();
    expect(part).toContain('data-slider-layout="split"');
    // no navy shade and no words over the image
    expect(part).not.toContain('bg-gradient-to-t');
    expect(part).not.toContain('data-tone="deep"');
    expect(part.match(/aria-roledescription="slide"/g)?.length).toBe(3);
  });

  it('puts the words in a column of their own, before the image in the page and above it from 768 px', () => {
    const [first, , third] = slider().split('aria-roledescription="slide"').slice(1);
    // the words come first in the page; the image is drawn first on a phone only
    expect(first.indexOf('تازه از کارگاه')).toBeLessThan(first.indexOf('<picture'));
    expect(first).toMatch(/<p class="[^"]*text-brand[^"]*">تازه از کارگاه<\/p>/);
    expect(first).toMatch(/<h1 class="[^"]*font-heading[^"]*">کالکشن &lt;b&gt;هفت‌رنگ&lt;\/b&gt;<\/h1>/);
    expect(first).toMatch(/<a[^>]*href="\/collections\/x"[^>]*><span[^>]*>دیدن کالکشن<\/span>/);
    expect(first).toMatch(/class="relative order-first aspect-\[4\/5\][^"]*md:order-none[^"]*"/);
    // the phone's own crop is the one for any screen narrower than the two halves
    expect(first).toContain(`<source media="(max-width: 767px)" srcSet="/media/${SHA('b')}.webp" width="800" height="1000"/>`);
    expect(first).toMatch(new RegExp(`<img src="/media/${SHA('a')}.webp" alt="گردنبند روی گردن"[^>]*loading="eager" fetchPriority="high"`));
    // a slide that is only an image gives it the whole row
    expect(third).not.toContain('bg-muted px-4');
    expect(third).toContain('md:col-span-2');
  });

  it('draws the shortcuts as one row of links under the slider, only those with words and a good address', () => {
    const part = slider();
    const nav = part.slice(part.indexOf('<nav aria-label="میان‌برها"'));
    expect(nav).toMatch(/^<nav aria-label="میان‌برها"/);
    expect(nav).toMatch(/<a[^>]*href="\/categories\/%DA%AF[^"]*"[^>]*>گردنبند<\/a>/);
    expect(nav).toMatch(/<a href="https:\/\/example\.com\/papital" rel="noopener noreferrer"[^>]*>اینستاگرام<\/a>/);
    expect(nav.match(/<a /g)?.length).toBe(2);
    for (const gone of ['javascript:', 'evil.example', '>بد<', 'پنهان']) expect(drawn(), gone).not.toContain(gone);
  });

  it('keeps a light row for the marks before the script, so nothing under it moves when they come', () => {
    const part = slider();
    expect(part).toContain('<div class="flex min-h-11 justify-center border-t border-border bg-muted"></div>');
    for (const control of ['اسلاید بعدی', 'اسلاید قبلی', 'ایستادن اسلایدها', 'اسلاید ۱']) expect(part).not.toContain(`aria-label="${control}"`);
  });
});

describe('what the site keeps of a slider', () => {
  it('draws a slide\'s line above its title in the old layout too, even when it is the slide\'s only words', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { MemoryRouter } = await import('react-router');
    const { HomeSlider } = await import('../app/components/home/HomeSlider');
    const slide = { image: { sha256: SHA('a'), width: 1600, height: 600, alt: 'x', thumb: false }, mobileImage: null, kicker: 'فقط خط بالا', title: '', text: '', buttonLabel: '', href: '', external: false };
    const markup = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(HomeSlider, { slides: [slide], heading: false })));
    expect(markup).toContain('فقط خط بالا');
    expect(markup).not.toContain('data-slider-layout');
  });

  it('leaves out a shortcut whose words are only an invisible mark', () => {
    const [part] = siteHomeSections([{ kind: 'slider', slides: [{ image: image('a', 'x'), title: 't' }], shortcuts: [{ label: '\u200c', href: '/products', external: false }] }]);
    expect(part?.kind === 'slider' ? part.shortcuts : null).toEqual([]);
  });

  it('takes «split» and nothing else as the other layout, and at most six shortcuts', () => {
    const img = image('a', 'x');
    const read = (value: Record<string, unknown>) => siteHomeSections([{ kind: 'slider', slides: [{ image: img, title: 't' }], ...value }])[0];
    const layoutOf = (value: unknown) => { const part = read({ layout: value }); return part?.kind === 'slider' ? part.layout : null; };
    expect(layoutOf('split')).toBe('split');
    for (const other of [undefined, 'overlay', 'grid', 1, null]) expect(layoutOf(other), String(other)).toBe('overlay');
    const many = Array.from({ length: 8 }, (_, i) => ({ label: `م${i}`, href: '/products', external: false }));
    const part = read({ shortcuts: many });
    expect(part?.kind === 'slider' ? part.shortcuts.length : -1).toBe(6);
    const none = read({ shortcuts: 'x' });
    expect(none?.kind === 'slider' ? none.shortcuts : null).toEqual([]);
    // a slide's line above its title is text, never markup
    const kicked = read({ slides: [{ image: img, kicker: '  <i>خط</i>\n بالا ', title: 't' }] });
    expect(kicked?.kind === 'slider' ? kicked.slides[0].kicker : null).toBe('<i>خط</i> بالا');
  });
});
