// Brand redesign, piece E: the home page in the brand book's colours and shapes. The slider's words sit on a navy shade
// in mist (never black and white), its marks are single diamonds, the collections are not pills, and the trust strip is
// never set under 14px. Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3954;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

const image = (letter: string, alt: string) => ({ sha256: letter.repeat(64), width: 1600, height: 600, alt, thumb: false });
const HOME = {
  seoTitle: '', seoDescription: '', shareImage: null, updatedAt: '2026-11-30T08:00:00.000Z',
  sections: [
    {
      kind: 'slider',
      slides: [
        { image: image('a', 'کاشی'), mobileImage: null, title: 'هر قطعه، تکه‌ای از تاریخ', text: 'زیورآلات کاشی', buttonLabel: 'دیدن محصولات', href: '/products', external: false },
        { image: image('b', 'کارگاه'), mobileImage: null, title: 'اسلاید دوم', text: '', buttonLabel: '', href: '', external: false },
      ],
    },
    { kind: 'homeCategories', title: 'خرید بر اساس دسته' },
    { kind: 'homeWhy', points: [{ icon: 'hand', text: 'ساخت دست' }, { icon: 'truck', text: '' }, { icon: 'heart', text: 'زنان هنرمند' }, { icon: 'building', text: 'هدیهٔ سازمانی' }] },
    { kind: 'homeCollections', title: 'کالکشن‌ها', text: 'هر کالکشن از یک نقش کاشی می‌آید.' },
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
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler(build, 'production');
});

afterAll(() => {
  mock?.kill();
});

const home = async () => {
  const html = await (await handle(new Request('http://localhost/'))).text();
  return html.slice(html.indexOf('<main'), html.indexOf('</main>'));
};
const part = (html: string, name: string) => {
  const at = html.indexOf(`data-home-part="${name}"`);
  expect(at, name).toBeGreaterThan(-1);
  const start = html.lastIndexOf('<section', at);
  return html.slice(start, html.indexOf('</section>', at));
};

describe('the home page in the brand book', () => {
  it('sets the slide words in mist on a navy shade, with a mist button, never black or white', async () => {
    const slider = part(await home(), 'slider');
    expect(slider).toContain('bg-gradient-to-t from-primary/85 via-primary/50 to-transparent');
    expect(slider).toContain('text-primary-foreground');
    expect(slider).toMatch(/<a [^>]*class="[^"]*bg-primary-foreground[^"]*text-primary[^"]*"[^>]*href="\/products"/);
    expect(slider).toMatch(/<h1 class="[^"]*font-heading[^"]*"[^>]*>هر قطعه، تکه‌ای از تاریخ/);
  });

  it('draws no black, white or grey utility colour and no pill anywhere on the page', async () => {
    const page = await home();
    expect(page).not.toMatch(/\b(?:bg|text|from|via|to|border)-(?:black|white|neutral-\d+|gray-\d+)\b/);
    expect(page).not.toMatch(/\brounded-full\b/);
  });

  it('keeps the slider controls the page draws later in the brand book shapes: square-cornered arrows and diamond marks', async () => {
    // the arrows and the marks come once the page runs in the browser, so they are read from the component itself
    const source = await readFile(path.join(import.meta.dirname, '../app/components/home/HomeSlider.tsx'), 'utf8');
    expect(source).not.toMatch(/rounded-full|bg-white|text-white|from-black|text-neutral/);
    expect(source).toContain('block size-2 rotate-45');
    expect(source).toMatch(/const arrow = '[^']*rounded-control[^']*'/);
  });

  it('writes the trust strip at 14px or more and the collections as square-cornered links', async () => {
    const page = await home();
    const why = part(page, 'homeWhy');
    expect(why).toMatch(/<ul class="[^"]*\btext-sm\b[^"]*lg:text-base/);
    expect(why).not.toMatch(/\btext-xs\b/);
    const collections = part(page, 'homeCollections');
    const links = [...collections.matchAll(/<a [^>]*class="([^"]*)"/g)].map(match => match[1]);
    expect(links.length).toBeGreaterThan(0);
    for (const classes of links) expect(classes.split(' ')).toEqual(expect.arrayContaining(['rounded-control', 'border-border']));
  });
});
