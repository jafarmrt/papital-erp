// v12 phase 10g, part 2: the bar and the pop-up of the ERP's «اعلان‌های سایت» on the site's pages, as a browser without
// JavaScript gets them, against the mock Storefront API (MOCK_NOTICES), and the rules the browser keeps. Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { closedBarStamp, popupAllowedOn, popupParagraphs, popupRested, popupSeenValue, siteBar, sitePopup, siteNotices } from '../app/lib/notices';

const PORT = 3946;
const KEY = 'test-key-not-a-secret';
const BAR_STAMP = 'a'.repeat(24);
const POPUP_STAMP = 'b'.repeat(24);
const NOTICES = {
  bar: { stamp: BAR_STAMP, text: 'ارسال رایگان <b>تا یلدا</b>', color: 'dark', href: 'https://blog.example/yalda?a=%2F', external: true, linkLabel: 'بیشتر بخوانید' },
  popup: {
    stamp: POPUP_STAMP, title: 'تخفیف یلدای پاپیتال', text: 'یک خط\nخط دوم\n\nبند دوم', image: null, buttonLabel: '', href: '', external: false,
    discountCode: 'YALDA-1405', scope: 'all', delaySeconds: 8,
  },
};
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;
let built: ServerBuild;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_NOTICES: JSON.stringify(NOTICES) },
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
  built = build;
  handle = createRequestHandler(build, 'production');
});

afterAll(() => {
  mock?.kill();
});

/** The page as drawn, without the hydration data that follows it (that holds the answers as data, not as markup) */
const markup = async (pathname: string, cookie = '') => {
  const res = await handle(new Request(`http://localhost${pathname}`, cookie ? { headers: { cookie } } : {}));
  expect(res.status).toBe(200);
  const text = await res.text();
  const cut = text.indexOf('window.__reactRouterContext');
  return cut < 0 ? text : text.slice(0, cut);
};
const barOf = (page: string) => {
  const start = page.indexOf('data-notice-bar');
  return start < 0 ? '' : page.slice(start, page.indexOf('</aside>', start));
};

describe('the notice bar', () => {
  it('is drawn by the server above the header, as text, with its outside link as written', async () => {
    const page = await markup('/');
    const bar = barOf(page);
    expect(bar).not.toBe('');
    expect(page.indexOf('data-notice-bar')).toBeLessThan(page.indexOf('<header'));
    expect(bar).toContain('ارسال رایگان &lt;b&gt;تا یلدا&lt;/b&gt;');
    expect(bar).toContain('bg-primary');
    // on the navy bar a link's focus ring is the page colour, not the mid blue (2:1 on navy)
    expect(page).toMatch(/<aside aria-label="اعلان" data-notice-bar="true" data-tone="deep" class="bg-primary /);
    expect(bar).toMatch(/href="https:\/\/blog\.example\/yalda\?a=%2F" rel="noopener noreferrer"[^>]*>بیشتر بخوانید/);
    // the close button comes with the page's script, not in the page a browser without JavaScript reads
    expect(bar).not.toContain('بستن اعلان');
  });

  it('is on every page, the cart and the account too', async () => {
    for (const pathname of ['/products', '/cart', '/account/sign-in', '/about']) expect(barOf(await markup(pathname)), pathname).not.toBe('');
  });

  it('is not drawn for a browser that closed it, and is drawn again for a new or changed bar', async () => {
    expect(barOf(await markup('/', `sf_bar_closed=${BAR_STAMP}`))).toBe('');
    expect(barOf(await markup('/', `sf_bar_closed=${'c'.repeat(24)}`))).not.toBe('');
    expect(barOf(await markup('/', 'sf_bar_closed=garbled%ZZ'))).not.toBe('');
  });
});

describe('the pop-up', () => {
  it('is never in the page the server draws', async () => {
    const page = await markup('/');
    expect(page).not.toContain('data-notice-popup');
    expect(page).not.toContain('تخفیف یلدای پاپیتال');
    expect(page).not.toContain('YALDA-1405');
  });

  it('opens only where it may: never on the cart, the checkout, an order, the account or a preview; «home» only on the home page', () => {
    expect(popupAllowedOn(['root', 'routes/home'], 'all')).toBe(true);
    expect(popupAllowedOn(['root', 'products'], 'all')).toBe(true);
    expect(popupAllowedOn(['root', 'products'], 'home')).toBe(false);
    expect(popupAllowedOn(['root', 'routes/home'], 'home')).toBe(true);
    for (const id of ['routes/cart', 'routes/checkout', 'routes/order', 'routes/orderTrack', 'routes/account', 'routes/accountSignIn', 'routes/accountContact', 'routes/pagePreview']) {
      expect(popupAllowedOn(['root', id], 'all'), id).toBe(false);
    }
  });

  it('never opens on a page of the cart, the checkout, an order, the account or a preview, whatever its route file is called', () => {
    const routes = built.routes as Record<string, { id: string; path?: string; parentId?: string; module: { default?: unknown } }>;
    const fullPath = (id: string): string => {
      const route = routes[id];
      const parent = route.parentId ? fullPath(route.parentId) : '';
      return [parent, route.path ?? ''].filter(Boolean).join('/');
    };
    const pages = Object.values(routes).filter(route => typeof route.module.default === 'function');
    const shopping = pages.filter(route => /^(account|cart|checkout|orders|preview)(\/|$)/.test(fullPath(route.id)));
    expect(shopping.map(route => fullPath(route.id)).sort()).toEqual(expect.arrayContaining(['account', 'account/sign-in', 'cart', 'checkout', 'orders/:number', 'orders/track', 'preview/:token']));
    for (const route of shopping) expect(popupAllowedOn(['root', route.id], 'all'), fullPath(route.id)).toBe(false);
    const others = pages.filter(route => route.id !== 'root' && !shopping.includes(route));
    for (const route of others) expect(popupAllowedOn(['root', route.id], 'all'), fullPath(route.id)).toBe(true);
  });

  it('opens once in seven days in a browser', () => {
    const now = Date.UTC(2026, 10, 30, 12);
    const day = 24 * 60 * 60 * 1000;
    expect(popupRested(null, now)).toBe(true);
    expect(popupRested(popupSeenValue(POPUP_STAMP, now - day), now)).toBe(false);
    expect(popupRested(popupSeenValue(POPUP_STAMP, now - 6 * day), now)).toBe(false);
    // another pop-up within the days rests too: at most one a week
    expect(popupRested(popupSeenValue('d'.repeat(24), now - 6 * day), now)).toBe(false);
    expect(popupRested(popupSeenValue(POPUP_STAMP, now - 7 * day), now)).toBe(true);
    expect(popupRested('not json', now)).toBe(true);
    expect(popupRested(popupSeenValue(POPUP_STAMP, now + day), now)).toBe(true);
  });

  it('keeps its lines and paragraphs as text', () => {
    expect(popupParagraphs('یک خط\nخط دوم\n\nبند دوم')).toEqual([['یک خط', 'خط دوم'], ['بند دوم']]);
  });
});

describe('what the site takes from the answer', () => {
  it('drops a link that is not a path of the site or an https address, and a colour or stamp it does not know', () => {
    expect(siteBar({ ...NOTICES.bar, href: 'javascript:alert(1)', external: false })).toMatchObject({ href: '', linkLabel: '' });
    expect(siteBar({ ...NOTICES.bar, href: 'http://evil.example/', external: true })).toMatchObject({ href: '', linkLabel: '' });
    expect(siteBar({ ...NOTICES.bar, href: '//evil.example/', external: false })).toMatchObject({ href: '' });
    expect(siteBar({ ...NOTICES.bar, href: '/p/a b', external: false })).toMatchObject({ href: '' });
    expect(siteBar({ ...NOTICES.bar, href: '/collections/%D9%8A', external: false })).toMatchObject({ href: '/collections/%D9%8A', external: false });
    expect(siteBar({ ...NOTICES.bar, color: 'red' })?.color).toBe('brand');
    expect(siteBar({ ...NOTICES.bar, stamp: '12' })).toBeNull();
    expect(siteBar({ ...NOTICES.bar, text: '‌ ' })).toBeNull();
    expect(siteBar({ ...NOTICES.bar, text: 'یک\nدو' })?.text).toBe('یک دو');
  });

  it('never opens a pop-up in the first five seconds, and drops a code or a place it does not know', () => {
    expect(sitePopup({ ...NOTICES.popup, delaySeconds: 0 })?.delaySeconds).toBe(5);
    expect(sitePopup({ ...NOTICES.popup, delaySeconds: 9999 })?.delaySeconds).toBe(120);
    expect(sitePopup({ ...NOTICES.popup, delaySeconds: '8' })?.delaySeconds).toBe(5);
    expect(sitePopup({ ...NOTICES.popup, discountCode: '<b>x</b>' })?.discountCode).toBe('');
    expect(sitePopup({ ...NOTICES.popup, scope: 'cart' })).toBeNull();
    expect(sitePopup({ ...NOTICES.popup, title: '', text: '' })).toBeNull();
    expect(sitePopup({ ...NOTICES.popup, buttonLabel: 'بخرید', href: '/products', external: false })).toMatchObject({ buttonLabel: 'بخرید', href: '/products' });
    expect(sitePopup({ ...NOTICES.popup, buttonLabel: '', href: '/products' })).toMatchObject({ buttonLabel: '', href: '' });
    expect(siteNotices('nope')).toEqual({ bar: null, popup: null });
    expect(closedBarStamp('x')).toBe('');
  });
});
