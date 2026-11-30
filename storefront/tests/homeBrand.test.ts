// Brand redesign, piece E: the home page in the brand book's colours and shapes. The slider's words sit on a navy ground
// in mist (never black and white) that keeps them readable over a white photo, its marks are single diamonds, a focus ring
// on a navy ground is the page colour, the collections are not pills, and the trust strip is never set under 14px.
// Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { contrast } from './contrast';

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
    { kind: 'homeWholesale', title: 'خرید سازمانی', text: 'هدیهٔ سازمانی و خرید عمده', buttonLabel: 'درخواست', buttonHref: '/wholesale', secondLabel: '', secondHref: '' },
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
  it('sets the slide words in mist on a navy ground that reads at 4.5:1 even over a white photo, with a mist button', async () => {
    const slider = part(await home(), 'slider');
    // the words' own ground: navy at an alpha high enough for mist on it over pure white
    const ground = /<div data-tone="deep" class="bg-primary\/(\d+) [^"]*">([^]*?)<\/div><\/div><\/div>/.exec(slider);
    expect(ground, 'the words ground').not.toBeNull();
    const alpha = Number(ground![1]) / 100;
    const [navy, white] = [[0x16, 0x26, 0x44], [0xff, 0xff, 0xff]];
    const blend = `#${navy.map((c, i) => Math.round(alpha * c + (1 - alpha) * white[i]).toString(16).padStart(2, '0')).join('')}`;
    expect(contrast('#e9f1fe', blend)).toBeGreaterThanOrEqual(4.5);
    // every word of the slide stands on that ground, never on the fade above it, which holds nothing
    const words = ground![2];
    expect(words).toMatch(/<h1 class="[^"]*font-heading[^"]*"[^>]*>هر قطعه، تکه‌ای از تاریخ/);
    expect(words).toContain('زیورآلات کاشی');
    expect(words).toMatch(/<a [^>]*class="[^"]*\bbg-primary-foreground\b[^"]*\btext-primary(?=[\s"])[^"]*"[^>]*href="\/products"/);
    expect(slider).toMatch(/<div aria-hidden="true" class="[^"]*bg-gradient-to-t from-primary\/\d+ to-transparent[^"]*"><\/div>/);
    expect(slider).toContain('text-primary-foreground');
  });

  it('draws no black, white or grey utility colour and no pill in the main part of the page', async () => {
    const page = await home();
    expect(page).not.toMatch(/\b(?:bg|text|from|via|to|border)-(?:black|white|neutral-\d+|gray-\d+)\b/);
    expect(page).not.toMatch(/\brounded-full\b/);
  });

  it('keeps the slider controls the page draws later in the brand book shapes: barely rounded arrows and diamond marks', async () => {
    // the arrows and the marks come once the page runs in the browser, so they are read from the component itself
    const source = await readFile(path.join(import.meta.dirname, '../app/components/home/HomeSlider.tsx'), 'utf8');
    // every class string: the className attributes and the quoted constants and choices, with the comments taken out first
    const code = source.replace(/\/\*[^]*?\*\/|\/\/.*$/gm, '');
    const classes = [...code.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})|'([^'\n]*)'/g)].map(match => match[1] ?? match[2] ?? match[3]).join(' ');
    expect(classes).not.toMatch(/rounded-full|bg-white|text-white|from-black|text-neutral/);
    expect(source).toMatch(/const arrow = '[^']*rounded-control[^']*'/);
    // each mark is a single diamond
    expect(source).toMatch(/<span className=\{`block rotate-45 /);
    // on the navy shade a focus ring is the page colour, not the mid blue (2:1 there): the marks' shade is a deep ground
    expect(source).toMatch(/<div data-tone="deep" className="absolute inset-x-0 bottom-0 /);
    // and the marks and the play control (both drawn with `round`) take a two-band ring: the page colour outside and
    // navy in the gap, so it shows on the navy shade and on a white photo where the shade has faded
    expect(source).toMatch(/const round = '[^']*focus-visible:outline-background focus-visible:shadow-\[0_0_0_2px_var\(--primary\)\]'/);
    expect(source).toMatch(/className=\{`\$\{round\} absolute bottom-0 left-1 /);
    expect(source).toMatch(/onClick=\{\(\) => byHand\(index\)\} className=\{round\}/);
  });

  it('marks the navy grounds as deep, so a focus ring on them is the page colour', async () => {
    const page = await home();
    const css = await readFile(path.join(import.meta.dirname, '../app/app.css'), 'utf8');
    expect(css).toContain('[data-tone="deep"] :focus-visible { outline-color: var(--background); }');
    // the slide's words and the wholesale card
    expect(page).toMatch(/<div data-tone="deep" class="bg-primary\/\d+ /);
    expect(part(page, 'homeWholesale')).toMatch(/<div data-tone="deep" class="[^"]*\bbg-primary\b/);
  });

  it('writes the trust strip at 14px or more and the collections as barely rounded links', async () => {
    const page = await home();
    const why = part(page, 'homeWhy');
    expect(why).toMatch(/<ul class="[^"]*\btext-sm\b[^"]*lg:text-base/);
    expect(why).not.toMatch(/\btext-xs\b/);
    // nor the categories' product count under their names
    expect(part(page, 'homeCategories')).not.toMatch(/\btext-xs\b/);
    const collections = part(page, 'homeCollections');
    const links = [...collections.matchAll(/<a [^>]*class="([^"]*)"/g)].map(match => match[1]);
    expect(links.length).toBeGreaterThan(0);
    for (const classes of links) expect(classes.split(' ')).toEqual(expect.arrayContaining(['rounded-control', 'border-border']));
  });
});
