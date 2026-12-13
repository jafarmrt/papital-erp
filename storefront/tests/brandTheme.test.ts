// Brand redesign, piece C, and brand book 3.3 (Azar 1405, option «الف»): the site's theme is the brand book's palette, type and shapes. These read the stylesheet and
// the theme constant themselves, so a later change that drifts from the brand book (or loses contrast) fails here.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import ts from 'typescript';
import { PWA_THEME } from '../app/lib/brand';
import { cartCountLabel } from '../app/lib/format';
import { contrast } from './contrast';

const css = await readFile(path.join(import.meta.dirname, '../app/app.css'), 'utf8');
const BRAND = {
  lajvard: '#1c3080', shiri: '#f5eedd', 'shiri-dark': '#e9e2d2', panel: '#fbf8f0', firoozei: '#2aa7b5', 'firoozei-ink': '#0e6e7b',
  zarrin: '#dda62f', laki: '#a53b2a', sormeh: '#162644', 'ink-soft': '#5a607a', line: '#e3d9c3',
};
/** the old palette (brand book v2: mist, mid blue, the near-white page, ink on navy, the blue line) and the old green and red */
const OLD = ['#f8fbff', '#e9f1fe', '#3c5582', '#a9bde0', '#c9d8f5', '#4a5a78', '#00774b', '#c51a38'];
const ON_LAPIS_MUTED = '#c9cee3';
const token = (name: string) => new RegExp(`\\n  --${name}: ([^;]+);`).exec(css)?.[1] ?? '';
const resolve = (value: string): string => {
  const named = /^var\(--papital-([a-z-]+)\)$/.exec(value);
  return named ? (BRAND as Record<string, string>)[named[1]] ?? '' : value;
};
/** a colour at an alpha over another, as the eye sees it */
const over = (colour: string, alpha: number, ground: string) => {
  const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const [top, bottom] = [rgb(colour), rgb(ground)];
  return `#${top.map((c, i) => Math.round(alpha * c + (1 - alpha) * bottom[i]).toString(16).padStart(2, '0')).join('')}`;
};

describe('the brand book 3.3 palette', () => {
  it('names the screen colours of brand book 3.3 (the plain milk-white ground), and never the bronze foil', async () => {
    for (const [name, hex] of Object.entries(BRAND)) expect(token(`papital-${name}`).split(' ')[0], name).toBe(hex);
    const sources = ['../app/app.css', '../app/root.tsx', '../app/lib/brand.ts', '../app/routes/serviceWorker.ts'];
    for (const file of sources) expect(await readFile(path.join(import.meta.dirname, file), 'utf8'), file).not.toMatch(/a88a5a/i);
  });

  it('maps the theme onto it: milk-white page and header, tile-white cards, lapis titles, buttons and links, ink text', () => {
    expect(resolve(token('background'))).toBe(BRAND.shiri);
    expect(resolve(token('foreground'))).toBe(BRAND.sormeh);
    expect(resolve(token('primary'))).toBe(BRAND.lajvard);
    expect(resolve(token('primary-foreground'))).toBe(BRAND.shiri);
    expect(resolve(token('card'))).toBe(BRAND.panel);
    expect(resolve(token('muted'))).toBe(BRAND.panel);
    expect(resolve(token('brand'))).toBe(BRAND.lajvard);
    expect(resolve(token('chrome'))).toBe(BRAND.shiri);
    expect(resolve(token('chrome-foreground'))).toBe(BRAND.lajvard);
    expect(resolve(token('border'))).toBe(BRAND.line);
    expect(resolve(token('ring'))).toBe(BRAND.lajvard);
    expect(resolve(token('success'))).toBe(BRAND['firoozei-ink']);
    expect(resolve(token('destructive'))).toBe(BRAND.laki);
    expect(resolve(token('sale'))).toBe(BRAND.laki);
    expect(resolve(token('sale-foreground'))).toBe(BRAND.shiri);
    expect(css).toMatch(/h1, h2 \{ font-family: var\(--font-heading\); color: var\(--papital-lajvard\); \}/);
  });

  it('keeps every text pair of the theme at 4.5:1 or more', () => {
    const pairs: [string, string][] = [
      ['foreground', 'background'], ['foreground', 'muted'], ['muted-foreground', 'background'], ['muted-foreground', 'muted'], ['muted-foreground', 'card'],
      ['primary-foreground', 'primary'], ['brand-foreground', 'brand'], ['brand', 'background'], ['brand', 'card'], ['brand', 'muted'],
      ['success', 'background'], ['success', 'muted'], ['success', 'card'], ['destructive', 'background'], ['destructive', 'muted'], ['destructive', 'card'],
      ['sale-foreground', 'sale'], ['chrome-foreground', 'chrome'],
    ];
    for (const [text, ground] of pairs) {
      expect(contrast(resolve(token(text)), resolve(token(ground))), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the pairs the site guide measured: ink and lapis on milk-white, the secondary inks, gold and milk-white on lapis', () => {
    expect(contrast(BRAND.sormeh, BRAND.shiri)).toBeGreaterThanOrEqual(13);
    expect(contrast(BRAND.lajvard, BRAND.shiri)).toBeGreaterThanOrEqual(10);
    expect(contrast(BRAND['ink-soft'], BRAND.shiri)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(BRAND['ink-soft'], BRAND.panel)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ON_LAPIS_MUTED, BRAND.lajvard)).toBeGreaterThanOrEqual(7);
    expect(contrast(BRAND.zarrin, BRAND.lajvard)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(BRAND.shiri, BRAND.laki)).toBeGreaterThanOrEqual(4.5);
    // the slider's words: milk-white on the lapis curtain at 80%, even over a pure white photo
    expect(contrast(BRAND.shiri, over(BRAND.lajvard, 0.8, '#ffffff'))).toBeGreaterThanOrEqual(4.5);
    // and the deep sections take that secondary ink and a milk-white hairline by themselves
    expect(css).toContain(`[data-tone="deep"] { --foreground: var(--papital-shiri); --muted-foreground: ${ON_LAPIS_MUTED};`);
    // turquoise and gold never stand as text on a light ground: too faint there (the guide's 2.5:1 and 1.9:1)
    expect(contrast(BRAND.firoozei, BRAND.shiri)).toBeLessThan(3);
    expect(contrast(BRAND.zarrin, BRAND.shiri)).toBeLessThan(3);
  });

  it('gives the browser bar and the installed app the milk-white page colour', () => {
    expect(PWA_THEME).toEqual({ background: BRAND.shiri, theme: BRAND.shiri });
  });

  it('leaves no colour of the old palette in the site, and the dark milk-white on no large ground', async () => {
    const app = path.join(import.meta.dirname, '../app');
    const files = (await readdir(app, { recursive: true })).filter(name => /\.(tsx?|css)$/.test(name));
    for (const name of files) {
      const source = (await readFile(path.join(app, name), 'utf8')).toLowerCase();
      for (const old of OLD) expect(source.includes(old), `${name}: ${old}`).toBe(false);
      for (const old of ['papital-navy', 'papital-mist', 'papital-mid-blue', 'papital-page', 'ink-on-navy']) expect(source.includes(old), `${name}: ${old}`).toBe(false);
    }
    // the dark milk-white is a small label's colour only: no theme token, so no bg-* utility can paint a section with it
    expect(css.match(/var\(--papital-shiri-dark\)/g)).toBeNull();
  });

  it('draws no gradient on any ground of the site', async () => {
    const app = path.join(import.meta.dirname, '../app');
    const files = (await readdir(app, { recursive: true })).filter(name => /\.tsx?$/.test(name));
    for (const name of files) expect(classTexts(name, await readFile(path.join(app, name), 'utf8')), name).not.toMatch(/\bbg-(?:linear|radial|conic|gradient)-/);
  });
});

describe('the brand book type and shapes', () => {
  it('sets h1 and h2 in Doran with Vazirmatn behind it, and a small h2 in Vazirmatn', () => {
    expect(css).toMatch(/--font-heading: 'Doran', 'Vazirmatn'/);
    expect(css).toMatch(/h1, h2 \{ font-family: var\(--font-heading\); color: var\(--papital-lajvard\); \}/);
    expect(css).toMatch(/h2:where\(\.text-base, \.text-lg, \.text-sm\) \{ font-family: var\(--font-sans\); \}/);
  });

  it('draws a title rule as one diamond, never a row, and keeps the corners barely rounded', () => {
    const rule = /@utility tile-rule \{([^]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain("M4 0 8 4 4 8 0 4Z");
    expect(rule).toMatch(/mask-repeat: no-repeat/);
    expect(token('radius-control')).toBe('0.25rem');
    expect(token('radius-surface')).toBe('0.375rem');
  });
});

const PORT = 3951;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

// a page made in the ERP with a heading in its text and a form, since those draw titles and fields of their own
const FORM = {
  key: 'contact', title: 'تماس با ما', intro: 'پرسش‌تان را بنویسید.', submitLabel: 'فرستادن پیام', successMessage: 'پیام شما رسید.', stamp: '7'.repeat(32),
  fields: [
    { id: 'f1', kind: 'shortText', label: 'نام', required: true, help: '', options: [] },
    { id: 'f2', kind: 'mobile', label: 'شمارهٔ همراه', required: false, help: '', options: [] },
    { id: 'f3', kind: 'choice', label: 'موضوع', required: false, help: '', options: ['فروش', 'پشتیبانی'] },
    { id: 'f4', kind: 'date', label: 'روز تماس', required: false, help: '', options: [] },
    { id: 'f5', kind: 'longText', label: 'پیام', required: true, help: '', options: [] },
  ],
};
const MADE = {
  slug: 'talk-to-us', kind: 'custom', title: 'با ما در تماس باشید', noindex: false, updatedAt: '2026-11-24T08:00:00.000Z', seoTitle: '', seoDescription: '', shareImage: null,
  sections: [
    { kind: 'hero', background: 'brand', title: 'با ما در تماس باشید', text: 'کارگاهی کوچک.', image: null, buttonLabel: '', buttonHref: '' },
    { kind: 'text', background: 'white', doc: { type: 'doc', content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'چرا کاشی؟' }] },
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'زیر عنوان' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'متن.' }] },
    ] } },
    { kind: 'form', background: 'cream', form: FORM },
  ],
};

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_PAGES: JSON.stringify([MADE]), MOCK_FORMS: JSON.stringify({ contact: FORM }) },
    stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `http://127.0.0.1:${PORT}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  process.env.STOREFRONT_FORM_MIN_SECONDS = '0';
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler(build, 'production');
  await signedPages();
});

afterAll(() => {
  mock?.kill();
});

/** each page as a visitor sees it, with the cookie it needs (the cart, an order's key, a session, a sign-up's proof) */
const PAGES: [string, string][] = [
  '/', '/products', '/p/tile-necklace-sample', '/search', '/cart', '/categories', '/account/sign-in', '/account/sign-up', '/account/forgot-password',
  '/orders/track', '/wholesale', '/corporate-gift', '/pages/talk-to-us', '/forms/contact', '/nowhere',
].map(address => [address, '']);
const cookieOf = (response: Response, name: string) => (response.headers.getSetCookie().find(c => c.startsWith(`${name}=`)) ?? '').split(';')[0];
const post = (address: string, body: Record<string, string>, cookie = '') => handle(new Request(`http://localhost${address}`, {
  method: 'POST', body: new URLSearchParams(body),
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://localhost', ...(cookie ? { cookie } : {}) },
}));

/** the pages behind a cookie: the sign-up's second step, the account, the checkout with a cart, and the order just placed */
async function signedPages() {
  const proof = cookieOf(await post('/account/sign-in', { intent: 'verify-code', contact: '09123456789', code: '123456', next: '/' }), 'sf_proof');
  expect(proof).toMatch(/^sf_proof=/);
  PAGES.push(['/account/sign-up', proof]);
  // the robot-trap stamp of the sign-up's own second step
  const stamp = /name="formAt" value="([^"]+)"/.exec(await (await handle(new Request('http://localhost/account/sign-up', { headers: { cookie: proof } }))).text())?.[1] ?? '';
  expect(stamp).not.toBe('');
  const made = await post('/account/sign-up', { intent: 'register', phone: '09123456789', name: 'خریدار آزمون', password: 'رمز-آزمون-1405', next: '/', formAt: stamp }, proof);
  const session = cookieOf(made, 'sf_session');
  expect(session).toMatch(/^sf_session=/);
  PAGES.push(['/account', session]);
  const cart = cookieOf(await post('/cart', { intent: 'add', slug: 'tile-necklace-sample', quantity: '1' }), 'sf_cart');
  expect(cart).toMatch(/^sf_cart=/);
  PAGES.push(['/checkout', cart]);
  // signed in with a checked phone, the order needs no code
  const placed = await post('/checkout', {
    intent: 'place', requestKey: 'rk-brand-theme-0001', recipientName: 'گیرندهٔ آزمون', phone: '09123456789', province: 'تهران', city: 'تهران',
    address: 'خیابان آزمون، کوچهٔ نمونه، پلاک ۱', postalCode: '1234567890', note: '', shippingMethod: 'post',
  }, `${cart}; ${session}`);
  const order = /^\/orders\/(\d+)/.exec(placed.headers.get('location') ?? '')?.[1];
  expect(order, String(placed.status)).toBeTruthy();
  PAGES.push([`/orders/${order}`, `${cookieOf(placed, 'sf_orders')}; ${session}`.replace(/^; /, '')]);
}

const drawn = async ([address, cookie]: [string, string]) => {
  const response = await handle(new Request(`http://localhost${address}`, { headers: cookie ? { cookie } : {} }));
  expect(response.status, address).toBe(address === '/nowhere' ? 404 : 200);
  const html = await response.text();
  return html.slice(0, html.indexOf('window.__reactRouterContext'));
};
/** a pill or a large radius, black, white or a grey family, text under 14px, or a whole button filled mid blue on hover */
const OFF_BRAND = new RegExp([
  // a pill, a circle or a radius above the surface's, on any side or corner
  String.raw`\brounded(?:-[trblse]{1,2})?-(?:full|lg|[2-9]?xl|\[)`,
  // black, white, an arbitrary colour or a grey family, in any colour utility (a shadow included)
  String.raw`\b(?:bg|text|from|via|to|border(?:-[trblxyse])?|ring|outline|fill|stroke|divide|shadow)-(?:black|white|\[(?:#|rgb|hsl)|(?:neutral|gray|slate|zinc|stone)-\d+)`,
  // text under 14px, named or written in px or rem
  String.raw`\btext-(?:xs\b|\[(?:0?\.\d+r?em|(?:\d|1[0-3])(?:\.\d+)?px)\])`,
  // a whole control filled mid blue when pointed at, pressed or focused
  String.raw`\b(?:hover|focus|focus-visible|focus-within|active|group-hover|peer-hover|aria-[\w-]+|data-\[[^\]]*\]):bg-brand(?![-\w])`,
].join('|'));
const SIZE = /(?:^|\s)text-(xs|sm|base|lg|xl|[2-9]xl|\[[^\]]+\])(?=\s|$)/;

describe('the pages as drawn', () => {
  it('name no Doran face while the server has none, and only the faces it has once the owner copies them', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'brand-theme-fonts-'));
    const before = process.env.STOREFRONT_BRAND_FONT_DIR;
    process.env.STOREFRONT_BRAND_FONT_DIR = path.join(folder, 'missing');
    try {
      // without the files a face named on the page is a 404 in the browser's console on every page
      expect(await drawn(['/', ''])).not.toContain('/brand-fonts/');
      await writeFile(path.join(folder, 'DoranClassicDotsFaNum-Bold.woff2'), 'not-really-a-font');
      process.env.STOREFRONT_BRAND_FONT_DIR = folder;
      const home = await drawn(['/', '']);
      expect(home.match(/@font-face/g)).toHaveLength(1);
      expect(home).toMatch(/<style>@font-face \{ font-family: 'Doran'; src: url\('\/brand-fonts\/DoranClassicDotsFaNum-Bold\.woff2\?v=[0-9a-f]{12}'\) format\('woff2'\); font-weight: 700; font-display: swap; \}<\/style>/);
    } finally {
      if (before === undefined) delete process.env.STOREFRONT_BRAND_FONT_DIR;
      else process.env.STOREFRONT_BRAND_FONT_DIR = before;
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('give every field an edge of 3:1 or more (the secondary ink, not the hairline colour)', async () => {
    const seen = new Map<string, number>();
    for (const entry of PAGES) {
      const address = entry[0];
      // a page drawn twice (the sign-up, before and after its code) is counted apart
      const drawing = entry[1] ? `${address} (${entry[1].split('=')[0]})` : address;
      for (const field of (await drawn(entry)).matchAll(/<(input|select|textarea)\b[^>]*>/g)) {
        if (/type="(hidden|checkbox|radio|submit)"/.test(field[0])) continue;
        seen.set(drawing, (seen.get(drawing) ?? 0) + 1);
        expect(field[0], `${address}: ${field[0].slice(0, 120)}`).not.toMatch(/class="[^"]*\bborder-border\b/);
      }
    }
    // the pages with the most fields were really drawn with them (a page that lost its cookie would pass empty)
    for (const address of ['/checkout (sf_cart)', '/account/sign-up (sf_proof)', '/pages/talk-to-us', '/forms/contact']) expect(seen.get(address) ?? 0, address).toBeGreaterThan(2);
    expect([...seen.keys()].some(address => address.startsWith('/orders/') && address !== '/orders/track'), 'the order page').toBe(true);
  });

  it('draw no pill, no black, white or grey utility colour and no text under 14px anywhere, the header, bottom bar and footer included', async () => {
    for (const entry of PAGES) {
      const page = (await drawn(entry)).replace(/<head>[^]*?<\/head>/, '');
      const address = entry[1] ? `${entry[0]} (${entry[1].split('=')[0]})` : entry[0];
      expect(page, address).not.toMatch(OFF_BRAND);
    }
    // the cart's count in the header and the bottom bar was really drawn, as a small square-cornered lapis label
    const checkout = await drawn(PAGES.find(([address, cookie]) => address === '/checkout' && cookie)!);
    expect(checkout.match(/class="absolute [^"]*\brounded-control bg-brand\b[^"]*\btext-sm\b[^"]*"/g)).toHaveLength(2);
  });

  it('never set a title in Doran under 20px: every h1 and h2 has a size, and only an h2 may be smaller (it stays in Vazirmatn)', async () => {
    const made = await drawn(['/pages/talk-to-us', '']);
    expect(made, 'the heading the owner wrote in a text').toMatch(/<h2\b[^>]*>(?:<[^>]+>)*چرا کاشی؟/);
    for (const entry of PAGES) {
      const address = entry[0];
      for (const title of (await drawn(entry)).matchAll(/<(h1|h2)\b[^>]*>/g)) {
        const classes = /class="([^"]*)"/.exec(title[0])?.[1] ?? '';
        if (/\bsr-only\b/.test(classes)) continue;
        const size = SIZE.exec(classes)?.[1] ?? '';
        const small = ['xs', 'sm', 'base', 'lg'].includes(size) || size.startsWith('[');
        expect(size, `${address}: ${title[0]}`).not.toBe('');
        if (small) expect(title[1] === 'h2' && ['sm', 'base', 'lg'].includes(size), `${address}: ${title[0]}`).toBe(true);
      }
    }
  });
});

describe('the site\'s own sources', () => {
  it('name no pill, black, white, grey, 12px text or mid-blue hover fill in any component, including those a page draws only now and then', async () => {
    // the notice popup, a page's «افراد» part, the floating chat button and an address's «پیش‌فرض» tag are drawn only with
    // the ERP's settings or a customer's data, so their classes are read from the sources: every string and JSX text the
    // TypeScript parser finds (so a comment, or a `/*` or `//` inside a string, neither hides nor adds anything)
    const app = path.join(import.meta.dirname, '../app');
    const files = (await readdir(app, { recursive: true })).filter(name => /\.tsx?$/.test(name));
    expect(files.length).toBeGreaterThan(40);
    for (const name of files) {
      const code = classTexts(name, await readFile(path.join(app, name), 'utf8'));
      expect(code, name).not.toMatch(OFF_BRAND);
    }
  });
});

/** every string, template part and JSX text of a source file, as the TypeScript parser reads it */
function classTexts(name: string, source: string): string {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, false, name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const texts: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node)
      || ts.isTemplateTail(node) || ts.isJsxText(node)) texts.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return texts.join('\n');
}

describe('the rule itself', () => {
  it('catches what the brand book rules out, and lets the brand book\'s own shapes and labels through', () => {
    for (const bad of ['rounded-full', 'rounded-lg', 'rounded-t-full', 'rounded-s-xl', 'rounded-[12px]', 'bg-white', 'border-t-white', 'shadow-black/20',
      'bg-[#000]', 'bg-[rgb(0,0,0)]', 'text-slate-500', 'text-xs', 'text-[12px]', 'text-[12.5px]', 'text-[0.75rem]', 'hover:bg-brand', 'focus-visible:bg-brand',
      'active:bg-brand/90']) expect(bad, bad).toMatch(OFF_BRAND);
    for (const good of ['rounded-control', 'rounded-surface', 'bg-card', 'bg-brand', 'bg-brand-soft', 'hover:bg-brand-soft', 'text-sm', 'text-[15px]',
      'text-brand', 'shadow-lg', 'focus-visible:outline-background']) expect(good, good).not.toMatch(OFF_BRAND);
    // a comment, or a comment-like run in a string, neither hides a class nor adds one
    expect(classTexts('a.tsx', "const a = 'image/*'; const b = <p className=\"rounded-full\">x</p>; // */")).toMatch(OFF_BRAND);
    expect(classTexts('a.ts', "const r = /^W\\//; const c = 'bg-white';")).toMatch(OFF_BRAND);
    expect(classTexts('a.tsx', "/* rounded-full */ const c = 'bg-card'; // text-xs")).not.toMatch(OFF_BRAND);
  });
});

describe('the cart\'s count and the bottom bar', () => {
  it('shows the count up to ۹۹ and «۹۹+» above, so its label never covers the icon', () => {
    expect(cartCountLabel(1)).toBe('۱');
    expect(cartCountLabel(99)).toBe('۹۹');
    expect(cartCountLabel(100)).toBe('۹۹+');
    expect(cartCountLabel(1980)).toBe('۹۹+');
  });

  it('sets the bottom bar\'s labels at 14px on two lines when they need them, in a bar the page leaves room for', async () => {
    const page = await drawn(['/', '']);
    const bar = /<nav [^>]*data-bottom-nav[^>]*>([^]*?)<\/nav>/.exec(page)?.[1] ?? '';
    expect(bar.match(/<a [^>]*class="flex min-h-16 [^"]*\btext-sm\b/g)?.length).toBeGreaterThan(2);
    expect(bar).toMatch(/<span class="line-clamp-2 [^"]*\bpy-0\.5\b[^"]*\bleading-4\b[^"]*">/);
    expect(bar).not.toMatch(/\btruncate\b/);
    // a word breaks only after its half-space, never inside a joined run of letters
    expect(bar).toContain('دسته\u200c<wbr/>ها');
    expect(page).toContain('<div aria-hidden="true" class="h-[calc(4rem+env(safe-area-inset-bottom))] md:hidden"></div>');
    // the floating chat button sits above that bar; it is navy itself, so its focus ring is a page-coloured band next to it
    // (seen on a navy section) and a navy outline outside that (seen on the page)
    const source = await readFile(path.join(import.meta.dirname, '../app/components/FloatingWhatsApp.tsx'), 'utf8');
    expect(source).toMatch(/bottom-\[calc\(4\.75rem\+env\(safe-area-inset-bottom\)\)\][^"]*\brounded-control\b[^"]*focus-visible:outline-primary focus-visible:shadow-\[0_0_0_2px_var\(--background\)\]/);
  });

  it('draws «۹۹+» on the cart in the header and the bottom bar, and the full number in the link\'s name', async () => {
    const many = await drawn(['/cart', 'sf_cart=tile-necklace-sample~99%7Ctile-earrings-sample~99']);
    expect(many.match(/>۹۹\+</g)).toHaveLength(2);
    expect(many).toContain('aria-label="سبد خرید، ۱۹۸ کالا"');
  });
});
