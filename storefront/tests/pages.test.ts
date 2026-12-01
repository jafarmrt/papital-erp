// The pages as a buyer's browser gets them: rendered on the server from the mock Storefront API with the synthetic
// sample (mock/sample), without running any JavaScript. Run `npm run build` first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3911;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: {
      ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY,
      MOCK_SEO: JSON.stringify({
        verification: { google: 'google-code_1', bing: '' }, analytics: { provider: 'ga4', id: 'G-TEST123', url: '' },
        alternateSiteUrl: 'https://papital.gallery',
      }),
      MOCK_ENDED_CAMPAIGNS: JSON.stringify([{ slug: 'nowruz-1404', title: 'نوروز با پاپیتال', products: ['tile-necklace-sample', 'gone-sample'] }]),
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

afterAll(() => {
  mock?.kill();
});

const page = async (pathname: string) => {
  const res = await handle(new Request(`http://localhost${pathname}`));
  return { status: res.status, html: await res.text() };
};

describe('storefront pages', () => {
  it('renders the home page in Persian, right to left, with the products and their prices in the HTML', async () => {
    const { status, html } = await page('/');
    expect(status).toBe(200);
    expect(html).toContain('<html lang="fa" dir="rtl">');
    expect(html).toContain('گردنبند کاشی نمونه');
    expect(html).toContain('۱٬۴۵۰٬۰۰۰ تومان');
  });

  it('fits the phone header in 360 px: the search is an icon that opens a full-width row, and the inline field is from sm up (v12 phase 7, site review 1.1)', async () => {
    const { html } = await page('/');
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    // red before: the search field sat in the phone row (w-32) beside the menu, the logo (max-w-40) and the cart
    expect(header).toContain('data-header-panel="search"');
    expect(header).toMatch(/<details[^>]*class="[^"]*sm:hidden[^"]*"[^>]*data-header-panel="search"/);
    expect(header).toMatch(/<form[^>]*class="ms-auto hidden sm:block/);
    expect(header).toContain('max-w-28');
    expect(header).not.toContain('w-32');
    expect(header).toContain('data-header-panel="menu"');
  });

  it('lists, filters and sorts on the server, so the list works without JavaScript', async () => {
    const all = await page('/products');
    expect(all.status).toBe(200);
    expect(all.html).toContain('۳ محصول');
    const filtered = await page(`/categories/${encodeURIComponent('گوشواره')}`);
    expect(filtered.status).toBe(200);
    expect(filtered.html).toContain('گوشوارهٔ کاشی نمونه');
    expect(filtered.html).not.toContain('ست هدیهٔ نمونه</a>');
    const cheapest = await page('/products?sort=price_asc');
    expect(cheapest.html.indexOf('گوشوارهٔ کاشی نمونه')).toBeLessThan(cheapest.html.indexOf('ست هدیهٔ نمونه</a>'));
  });

  it('points every order of a list to the list itself, keeps its category and a later page, and keeps a search out of search engines (v12 phase 10)', async () => {
    // red before: the canonical was the address as asked, so each order was a page of its own
    for (const asked of ['/products?sort=price_asc', '/products?page=1&sort=newest', '/products?x=1']) {
      const { html } = await page(asked);
      expect(html).toContain('<link rel="canonical" href="https://shop.example/products"/>');
      // v12 phase 12a: an order but the default is no page of its own for a search engine
      if (asked.includes('sort=')) expect(html).toContain('<meta name="robots" content="noindex"/>');
      else expect(html).not.toContain('name="robots"');
    }
    // v12 phase 12a: a category has its own address; another order of it points to it
    const category = `/categories/${encodeURIComponent('گوشواره')}`;
    expect((await page(`${category}?sort=price_desc&page=1`)).html).toContain(`<link rel="canonical" href="https://shop.example${category}"/>`);
    // a later page holds other products, so it is no copy of the first
    expect((await page(`${category}?page=2&sort=newest`)).html).toContain(`<link rel="canonical" href="https://shop.example${category}?page=2"/>`);
    // a page past the last is empty, so it stays out too
    expect((await page('/products?page=999')).html).toContain('<meta name="robots" content="noindex"/>');
    const search = await page('/products?sort=newest&q=%DA%AF%D8%B1%D8%AF%D9%86%D8%A8%D9%86%D8%AF');
    expect(search.html).toContain('<meta name="robots" content="noindex"/>');
    expect(search.html).toContain(`<link rel="canonical" href="https://shop.example/products?${new URLSearchParams({ q: 'گردنبند' }).toString()}"/>`);
  });

  it('renders a product with its price, stock, details and structured data', async () => {
    const { status, html } = await page('/p/tile-necklace-sample');
    expect(status).toBe(200);
    expect(html).toContain('<h1');
    expect(html).toContain('۱٬۴۵۰٬۰۰۰');
    expect(html).toContain('موجود');
    expect(html).toContain('"@type":"Product"');
    expect(html).toContain('"priceCurrency":"IRR"');
    expect(html).toContain('<link rel="canonical" href="https://shop.example/p/tile-necklace-sample"');
  });

  it('lists the other items of the same design on a product page, and no such row without one', async () => {
    const { html } = await page('/p/tile-necklace-sample');
    const start = html.indexOf('id="same-design"');
    const row = html.slice(start, html.indexOf('</section>', start));
    expect(html).toContain('از همین طرح');
    expect(row).toContain('/p/tile-earrings-sample');
    expect(html).not.toContain('"transferCode"');
    expect((await page('/p/gift-set-sample')).html).not.toContain('از همین طرح');
  });

  it('answers 404 for an unknown product, collection or address', async () => {
    expect((await page('/p/no-such-item')).status).toBe(404);
    expect((await page(`/collections/${encodeURIComponent('نیست')}`)).status).toBe(404);
    expect((await page('/no/such/page')).status).toBe(404);
    // a name longer than the ERP takes is a 404 here, not the ERP's 400 shown as «not available»
    expect((await page(`/p/${'a'.repeat(121)}`)).status).toBe(404);
    expect((await page(`/collections/${'ب'.repeat(101)}`)).status).toBe(404);
    expect((await page(`/categories/${'ب'.repeat(101)}`)).status).toBe(404);
    // v12 phase 12a: a category the shop has no product in is no page either
    expect((await page(`/categories/${encodeURIComponent('نیست')}`)).status).toBe(404);
  });

  it('keeps a real collection a page when a filter empties it', async () => {
    const { status, html } = await page(`/collections/${encodeURIComponent('نمونه‌الف')}?category=${encodeURIComponent('ست هدیه')}`);
    expect(status).toBe(200);
    expect(html).not.toContain('گردنبند کاشی نمونه</a>');
  });

  it('underlines only the open category in the header (and the phone\'s bottom bar marks «دسته‌ها»)', async () => {
    const { html } = await page(`/categories/${encodeURIComponent('گوشواره')}`);
    const header = html.replace(/<nav[^>]*data-bottom-nav[^]*?<\/nav>/, '');
    expect(header.match(/aria-current="page"/g)?.length).toBe(1);
    expect(html).toMatch(/<a aria-current="page"[^>]*href="\/categories\/[^"]+"|<a[^>]*href="\/categories\/[^"]+"[^>]*aria-current="page"/);
  });

  it('never puts the API key or the ERP address in a page', async () => {
    for (const p of ['/', '/products', '/p/tile-necklace-sample']) {
      const { html } = await page(p);
      expect(html).not.toContain(KEY);
      expect(html).not.toContain(`127.0.0.1:${PORT}`);
    }
  });

  it('hides the WhatsApp button while the ERP sends no number (switched off)', async () => {
    const { html } = await page('/p/tile-necklace-sample');
    // the shop's own number nowhere (v12 phase 12b: «اشتراک» still offers WhatsApp, to whomever the buyer picks)
    expect(html).not.toMatch(/wa\.me\/\d/);
    expect(html).not.toContain('سفارش در واتس‌اپ');
  });

  it('shows the logo set in the ERP, served as an image that can run nothing, with the default icon while none is set', async () => {
    const { html } = await page('/');
    const logo = /<img src="(\/brand\/logo\?v=[0-9a-f]{12})"/.exec(html);
    expect(logo).not.toBeNull();
    expect(html).toContain('<link rel="icon" href="/favicon.svg"');
    const res = await handle(new Request(`http://localhost${logo![1]}`));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
    expect((await handle(new Request('http://localhost/brand/favicon'))).status).toBe(404);
    expect((await handle(new Request('http://localhost/brand/other'))).status).toBe(404);
  });

  it('refuses an image name that is not a content hash, without calling the ERP', async () => {
    expect((await page('/media/..%2F..%2Fetc%2Fpasswd')).status).toBe(404);
    expect((await page('/media/abc.webp')).status).toBe(404);
  });
});

describe('search engines and information pages', () => {
  const withEnv = async (name: string, value: string, run: () => Promise<void>) => {
    const before = process.env[name];
    process.env[name] = value;
    try { await run(); } finally {
      if (before === undefined) delete process.env[name]; else process.env[name] = before;
    }
  };

  it('opens the shop to search engines with a sitemap that lists products, places and their photos', async () => {
    const robots = await page('/robots.txt');
    expect(robots.status).toBe(200);
    expect(robots.html).toContain('Sitemap: https://shop.example/sitemap.xml');
    expect(robots.html).toContain('Disallow: /healthz');
    expect(robots.html).not.toContain('Disallow: /\n');
    const sitemap = await page('/sitemap.xml');
    expect(sitemap.status).toBe(200);
    expect(sitemap.html).toContain('<loc>https://shop.example/p/tile-necklace-sample</loc>');
    // v12 phase 10d: while the shop has not turned «خبرها روی سایت بیایند» on, the site has no news: not in the map, and no page
    expect(sitemap.html).not.toContain('/news');
    expect((await page('/news')).status).toBe(404);
    expect((await page('/news/any-item')).status).toBe(404);
    // v12 phase 10c: a product carries the day its page last changed (the feed's `updatedAt`, a UTC day), before its photo;
    // a time without a zone is not a day anyone can trust, and a product without a time has none
    expect(sitemap.html).toMatch(/<url><loc>https:\/\/shop\.example\/p\/tile-necklace-sample<\/loc><lastmod>2026-11-20<\/lastmod><image:image>/);
    // the photo is the cover (the first of the feed's images), and only that one
    expect(sitemap.html).toContain(`<loc>https://shop.example/p/tile-necklace-sample</loc><lastmod>2026-11-20</lastmod><image:image><image:loc>https://shop.example/media/${'5a'.repeat(32)}.webp</image:loc></image:image></url>`);
    expect(sitemap.html).not.toContain('6b'.repeat(32));
    expect(sitemap.html).toMatch(/<url><loc>https:\/\/shop\.example\/p\/tile-earrings-sample<\/loc>(<image:image>|<\/url>)/);
    expect(sitemap.html).toMatch(/<url><loc>https:\/\/shop\.example\/p\/gift-set-sample<\/loc>(<image:image>|<\/url>)/);
    expect(sitemap.html.match(/<lastmod>/g)).toHaveLength(1);
    // the day is the feed's alone: no card and no product page carries it
    expect((await page('/p/tile-necklace-sample')).html).not.toContain('2026-11-20T21:45');
    expect(sitemap.html).toContain('<loc>https://shop.example/shipping</loc>');
    expect(sitemap.html).toContain('<loc>https://shop.example/collections/');
    expect(sitemap.html).not.toContain(KEY);
    expect((await page('/')).html).not.toContain('noindex');
  });

  it('shuts a preview or test address to search engines on every page', async () => {
    await withEnv('STOREFRONT_NOINDEX', '1', async () => {
      expect((await page('/robots.txt')).html).toContain('Disallow: /\n');
      expect((await page('/sitemap.xml')).status).toBe(404);
      expect((await page('/')).html).toContain('<meta name="robots" content="noindex, nofollow"/>');
    });
    await withEnv('STOREFRONT_SITE_URL', '', async () => {
      expect((await page('/robots.txt')).html).toContain('Disallow: /\n');
      expect((await page('/p/tile-necklace-sample')).html).not.toContain('application/ld+json');
    });
  });

  it('describes the shop, the product and its place in the shop as structured data with absolute links', async () => {
    const home = await page('/');
    expect(home.html).toContain('"@type":"Organization"');
    expect(home.html).toContain('"urlTemplate":"https://shop.example/products?q={search_term_string}"');
    const product = await page('/p/tile-necklace-sample');
    expect(product.html).toContain('"@type":"Product"');
    expect(product.html).toContain('"@type":"BreadcrumbList"');
    expect(product.html).toContain('"item":"https://shop.example/categories/');
    // the sample has no photos: a Product with an empty image list is an error to Google, so the field is left out
    expect(product.html).not.toContain('"image":[]');
  });

  it('writes the shipping page from the live settings, and marks a page whose text is still a draft', async () => {
    const shipping = await page('/shipping');
    expect(shipping.status).toBe(200);
    expect(shipping.html).toContain('پست پیشتاز');
    expect(shipping.html).toContain('هنگام تحویل به پیک');
    expect(shipping.html).toContain('۳٬۰۰۰٬۰۰۰ تومان');
    expect(shipping.html).not.toContain('پیش‌نویس');
    for (const slug of ['about', 'contact', 'terms', 'privacy']) {
      const info = await page(`/${slug}`);
      expect(info.status).toBe(200);
      expect(info.html).toContain('پیش‌نویس');
    }
    expect((await page('/')).html).toContain('href="/terms"');
    expect((await page('/about/extra')).status).toBe(404);
  });
});

describe('the product feed and the price-comparison sites (phase 8.5b)', () => {
  it('lists every product with a photo in Google\'s format, with its price in rial and its stock', async () => {
    const res = await handle(new Request('http://localhost/feeds/google.xml'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/xml');
    const body = await res.text();
    expect(body).toContain('<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">');
    expect(body).toContain('<g:id>SAMPLE-1</g:id>');
    expect(body).toContain('<link>https://shop.example/p/tile-necklace-sample</link>');
    expect(body).toContain(`<g:image_link>https://shop.example/media/${'5a'.repeat(32)}.webp</g:image_link>`);
    expect(body).toContain(`<g:additional_image_link>https://shop.example/media/${'6b'.repeat(32)}.webp</g:additional_image_link>`);
    expect(body).toContain('<g:price>14500000 IRR</g:price>');
    expect(body).toContain('<g:availability>in_stock</g:availability>');
    expect(body).toContain('<g:identifier_exists>no</g:identifier_exists>');
    // a product without a photo is left out (Google refuses it); the key never shows
    expect(body).not.toContain('SAMPLE-2');
    expect(body).not.toContain(KEY);
  });

  it('has no feed on a preview or test address', async () => {
    const before = process.env.STOREFRONT_NOINDEX;
    process.env.STOREFRONT_NOINDEX = '1';
    try {
      expect((await handle(new Request('http://localhost/feeds/google.xml'))).status).toBe(404);
    } finally {
      if (before === undefined) delete process.env.STOREFRONT_NOINDEX; else process.env.STOREFRONT_NOINDEX = before;
    }
  });

  it('names the product, its price in toman and its stock for Torob, and in Open Graph for the others', async () => {
    const { html } = await page('/p/tile-necklace-sample');
    expect(html).toContain('<meta name="product_id" content="SAMPLE-1"/>');
    expect(html).toContain('<meta name="product_price" content="1450000"/>');
    expect(html).toContain('<meta name="availability" content="instock"/>');
    expect(html).toContain('<meta property="product:price:amount" content="14500000"/>');
    expect(html).toContain('<meta property="product:price:currency" content="IRR"/>');
    expect((await page('/p/gift-set-sample')).html).toContain('<meta name="availability" content="outofstock"/>');
  });
});

describe('old addresses of the WooCommerce site (phase 8.5)', () => {
  const visit = (pathname: string) => handle(new Request(`http://localhost${pathname}`));

  it('sends an old product address, encoded or not, to its new page for good, with the campaign fields', async () => {
    const encoded = await visit(`/product/${encodeURIComponent('گردنبند-کاشی-نمونه')}/?utm_source=instagram&add-to-cart=5`);
    expect(encoded.status).toBe(301);
    expect(encoded.headers.get('location')).toBe('/p/tile-necklace-sample?utm_source=instagram');
    expect((await visit('/product/گردنبند-کاشی-نمونه')).headers.get('location')).toBe('/p/tile-necklace-sample');
    const byId = await visit('/?p=101');
    expect(byId.status).toBe(301);
    expect(byId.headers.get('location')).toBe('/p/tile-earrings-sample');
  });

  it('sends old tag, category and page addresses to their collection, category and page', async () => {
    expect((await visit(`/product-tag/${encodeURIComponent('نمونه‌الف')}/page/2/`)).headers.get('location')).toBe(`/collections/${encodeURIComponent('نمونه‌الف')}`);
    expect((await visit('/product-category/jewelry/earrings/')).headers.get('location')).toBe(`/categories/${encodeURIComponent('گوشواره')}`);
    expect((await visit('/about-us/')).headers.get('location')).toBe('/about');
  });

  it('follows a redirect to another old address in one hop, and never loops', async () => {
    expect((await visit('/our-story')).headers.get('location')).toBe('/about');
    expect((await visit('/loop-a')).status).toBe(404);
  });

  it('guesses for a WooCommerce address no redirect names, only for a while, and leaves the rest a 404', async () => {
    const unknown = await visit(`/product/${encodeURIComponent('دستبند-فیروزه')}/`);
    expect(unknown.status).toBe(302);
    expect(unknown.headers.get('location')).toBe(`/products?q=${encodeURIComponent('دستبند فیروزه')}`);
    expect(unknown.headers.get('cache-control')).toBe('no-store');
    expect((await visit('/shop/')).headers.get('location')).toBe('/products');
    const search = await visit('/?s=کاشی&post_type=product');
    expect(search.status).toBe(301);
    expect(search.headers.get('location')).toBe(`/products?q=${encodeURIComponent('کاشی')}`);
    expect((await visit('/wp-login.php')).status).toBe(404);
    // a campaign link to the home page stays the home page
    expect((await visit('/?utm_source=instagram')).status).toBe(200);
  });
});

describe('search-engine verification and visit statistics (phase 8.5)', () => {
  it('writes the verification code, loads the chosen statistics service and allows only its addresses', async () => {
    const res = await handle(new Request('http://localhost/'));
    const html = await res.text();
    expect(html).toContain('<meta name="google-site-verification" content="google-code_1"/>');
    expect(html).not.toContain('msvalidate.01');
    expect(html).toContain('https://www.googletagmanager.com/gtag/js?id=G-TEST123');
    expect(html).toContain(`gtag('config',"G-TEST123")`);
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'self' 'unsafe-inline' https://www.googletagmanager.com");
    expect(csp).toContain('connect-src \'self\' https://*.google-analytics.com');
    expect(csp).toContain("object-src 'none'");
  });

  it('names the brand\'s site in another language on the home page', async () => {
    const { html } = await page('/');
    expect(html).toContain('<link rel="alternate" hrefLang="fa" href="https://shop.example/"/>');
    expect(html).toContain('<link rel="alternate" hrefLang="en" href="https://papital.gallery/"/>');
  });

  it('never counts visits on a preview or test address', async () => {
    const before = process.env.STOREFRONT_NOINDEX;
    process.env.STOREFRONT_NOINDEX = '1';
    try {
      const res = await handle(new Request('http://localhost/'));
      const html = await res.text();
      expect(html).not.toContain('googletagmanager');
      expect(res.headers.get('content-security-policy')).not.toContain('googletagmanager');
    } finally {
      if (before === undefined) delete process.env.STOREFRONT_NOINDEX; else process.env.STOREFRONT_NOINDEX = before;
    }
  });
});

describe('the installable site (PWA)', () => {
  const withPwa = async (run: () => Promise<void>) => {
    process.env.STOREFRONT_PWA = '1';
    try { await run(); } finally { delete process.env.STOREFRONT_PWA; }
  };

  it('is off by default: no manifest, no worker, and the page removes a worker left from before', async () => {
    expect((await page('/manifest.webmanifest')).status).toBe(404);
    expect((await page('/sw.js')).status).toBe(404);
    expect((await page('/')).html).not.toContain('rel="manifest"');
  });

  it('switched on, describes the shop as an app with the shop icons when the ERP icon is not usable', async () => {
    await withPwa(async () => {
      const res = await handle(new Request('http://localhost/manifest.webmanifest'));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('application/manifest+json');
      const manifest = await res.json() as { name: string; dir: string; start_url: string; display: string; icons: Array<{ src: string; sizes: string; purpose: string }> };
      expect(manifest).toMatchObject({ name: 'گالری پاپیتال', dir: 'rtl', start_url: '/', display: 'standalone' });
      // the sample's logo is an SVG but it sets no browser icon, so the shop's own icons are used
      expect(manifest.icons.map(i => `${i.src} ${i.sizes} ${i.purpose}`)).toEqual([
        '/pwa/icon-192.png 192x192 any', '/pwa/icon-512.png 512x512 any', '/pwa/icon-maskable-512.png 512x512 maskable',
      ]);
      expect((await page('/')).html).toContain('<link rel="manifest" href="/manifest.webmanifest"/>');
    });
  });

  it('serves a worker that is never cached by the browser and never keeps pages, data or prices', async () => {
    await withPwa(async () => {
      const res = await handle(new Request('http://localhost/sw.js'));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/javascript');
      expect(res.headers.get('cache-control')).toBe('no-cache');
      const source = await res.text();
      expect(source).toContain("request.mode === 'navigate'");
      expect(source).toContain('اتصال به اینترنت برقرار نیست');
      // only build files, fonts, app icons and hash-named photos go to a cache
      expect(source.match(/cacheFirst\(request, [A-Z]+\)/g)).toEqual(['cacheFirst(request, STATIC)', 'cacheFirst(request, MEDIA)']);
      expect(source).not.toContain('/api/');
      expect(() => new Function(source)).not.toThrow();
    });
  });
});

describe('«صفحه‌های ویژه», the campaign pages (phase 8.5b)', () => {
  it('renders a campaign page with its text as paragraphs, its code to copy and its products in the chosen order', async () => {
    const { status, html } = await page('/campaigns/yalda');
    expect(status).toBe(200);
    expect(html).toContain('یلدا با پاپیتال</h1>');
    expect(html).toContain('<link rel="canonical" href="https://shop.example/campaigns/yalda"/>');
    expect(html).toContain('<p><span>یلدا شب کنار هم بودن است.');
    // a single line break stays a line break inside its paragraph
    expect(html).toMatch(/ارسال می‌شوند\.<\/span><span><br\/>اگر هدیه‌ای/);
    expect(html).toContain('YALDA1405');
    // site design piece 10: «کپی کد» comes only once the page runs, since without a script it can do nothing
    expect(html).toContain('<aside aria-label="کد تخفیف"');
    expect(html).not.toContain('کپی کد');
    // no countdown asked for: today's line, and no row of cards
    expect(html).toContain('>تا پایان ');
    expect(html).not.toContain('خبرهای این صفحه');
    expect(html.indexOf('ست هدیهٔ نمونه')).toBeLessThan(html.indexOf('گردنبند کاشی نمونه'));
    expect(html).not.toContain('گوشوارهٔ کاشی نمونه');
    expect(html).toContain('"@type":"BreadcrumbList"');
  });

  it('is a 404 for a page not on the site now and for an address no page can have', async () => {
    expect((await page('/campaigns/nowruz')).status).toBe(404);
    expect((await page('/campaigns/Yalda')).status).toBe(404);
    expect((await page(`/campaigns/${'a'.repeat(61)}`)).status).toBe(404);
  });

  it('says «این جشنواره تمام شد» on the address of a page whose days are over, with its products, as 410 out of search (v12 phase 10)', async () => {
    const { status, html } = await page('/campaigns/nowruz-1404');
    expect(status).toBe(410);
    expect(html).toContain('این جشنواره تمام شد</h1>');
    expect(html).toContain('«نوروز با پاپیتال» به پایان رسیده است.');
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(html).not.toContain('rel="canonical"');
    expect(html).toContain('گردنبند کاشی نمونه');
    expect(html).not.toContain('ست هدیهٔ نمونه</a>');
    expect(html).toMatch(/<a[^>]*href="\/products"[^>]*>همهٔ محصولات<\/a>/);
    // it is no page of the site: not in the sitemap, and no other address gets its words
    expect((await page('/sitemap.xml')).html).not.toContain('nowruz-1404');
    expect((await page('/campaigns/nowruz')).status).toBe(404);
  });

  it('takes the top of the home page while it asks for it, and is in the sitemap', async () => {
    const home = (await page('/')).html;
    expect(home).toContain('id="campaign-banner"');
    expect(home).toContain('href="/campaigns/yalda"');
    expect(home).not.toContain('این بار برای پوشیدن');
    expect((await page('/sitemap.xml')).html).toContain('<loc>https://shop.example/campaigns/yalda</loc>');
  });

  it('sends the short address of a page on the site now to it, for a while, with the campaign fields', async () => {
    const res = await handle(new Request('http://localhost/yalda?utm_source=instagram&x=1'));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/campaigns/yalda?utm_source=instagram');
    expect((await page('/nowruz')).status).toBe(404);
  });
});

describe('«قیمت پیش از تخفیف» (phase 10h)', () => {
  it('strikes the price before beside the price on the cards, with the ERP\'s percent, and only on the item that has one', async () => {
    const { html } = await page('/products');
    const cardOf = (slug: string) => {
      const at = html.indexOf(`href="/p/${slug}"`);
      const start = html.lastIndexOf('<article', at);
      return html.slice(start, html.indexOf('</article>', at));
    };
    const earrings = cardOf('tile-earrings-sample');
    expect(earrings).toContain('۲۰٪ تخفیف');
    expect(earrings).toMatch(/<span class="sr-only">قیمت پیش از تخفیف: <\/span><del>۱٬۱۲۰٬۰۰۰ تومان<\/del>/);
    expect(earrings).toContain('۸۹۰٬۰۰۰ تومان');
    const necklace = cardOf('tile-necklace-sample');
    expect(necklace).not.toContain('<del>');
    expect(necklace).not.toContain('data-discount');
  });

  it('shows it on the product page, marks it for Google as a struck-through price and names it for Torob; the price paid stays the price', async () => {
    const { html } = await page('/p/tile-earrings-sample');
    expect(html).toContain('<del>۱٬۱۲۰٬۰۰۰ تومان</del>');
    expect(html).toContain('۲۰٪ تخفیف');
    expect(html).toContain('<meta name="product_price" content="890000"/>');
    expect(html).toContain('<meta name="product_old_price" content="1120000"/>');
    expect(html).toContain('<meta property="product:price:amount" content="8900000"/>');
    const ld = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(m => JSON.parse(m[1]) as { '@type'?: string; offers?: Record<string, unknown> });
    const product = ld.find(item => item['@type'] === 'Product');
    expect(product?.offers).toMatchObject({
      price: '8900000', priceCurrency: 'IRR',
      priceSpecification: { '@type': 'UnitPriceSpecification', priceType: 'https://schema.org/StrikethroughPrice', price: '11200000', priceCurrency: 'IRR' },
    });
    const plain = await page('/p/tile-necklace-sample');
    expect(plain.html).not.toContain('product_old_price');
    expect(plain.html).not.toContain('StrikethroughPrice');
  });

  it('sends Google the price before as the price and the price paid as the sale price', async () => {
    const { feedItem } = await import('../app/routes/feedGoogle');
    const base = {
      slug: 'a', sku: 'A-1', name: 'نمونه', category: '', collections: [], retailPrice: '8900000', description: '', material: '', color: '',
      inStock: true, images: [], updatedAt: '', saleEndsOn: null,
    };
    const sale = feedItem({ ...base, compareAtPrice: '11200000', discountPercent: 20 }, 'https://shop.example');
    expect(sale).not.toContain('g:sale_price_effective_date');
    // v12 phase 11b: a timed sale has its days, from today to the end of its last day (Tehran time)
    const timed = feedItem({ ...base, compareAtPrice: '11200000', discountPercent: 20, saleEndsOn: '2026-12-15' }, 'https://shop.example', undefined, new Date('2026-12-01T21:00:00Z'));
    expect(timed).toContain('<g:sale_price>8900000 IRR</g:sale_price><g:sale_price_effective_date>2026-12-02T00:00:00+03:30/2026-12-15T23:59:59+03:30</g:sale_price_effective_date>');
    expect(sale).toContain('<g:price>11200000 IRR</g:price><g:sale_price>8900000 IRR</g:sale_price>');
    const plain = feedItem({ ...base, compareAtPrice: null, discountPercent: null }, 'https://shop.example');
    expect(plain).toContain('<g:price>8900000 IRR</g:price>');
    expect(plain).not.toContain('g:sale_price');
    // a product with no description of its own is named with the brand's motto, which never takes a full stop
    expect(plain).toContain('<description>نمونه؛ هر قطعه، تکه‌ای از تاریخ</description>');
  });

  it('draws nothing it would not trust', async () => {
    const { wasPriceOf } = await import('../app/lib/compareAt');
    const { siteProductCard } = await import('../app/lib/pages');
    expect(wasPriceOf({ retailPrice: '8900000', compareAtPrice: '11200000', discountPercent: 20 })).toEqual({ compareAtPrice: '11200000', discountPercent: 20 });
    for (const bad of [
      { compareAtPrice: '8900000', discountPercent: 20 }, { compareAtPrice: '8000000', discountPercent: 20 }, { compareAtPrice: '11200000.5', discountPercent: 20 },
      { compareAtPrice: '11200000', discountPercent: 0 }, { compareAtPrice: '11200000', discountPercent: 100 }, { compareAtPrice: '11200000', discountPercent: 20.5 },
      { compareAtPrice: 11200000, discountPercent: 20 }, { compareAtPrice: null, discountPercent: null }, {},
    ]) expect(wasPriceOf({ retailPrice: '8900000', ...bad }), JSON.stringify(bad)).toBeNull();
    const card = { slug: 'a', sku: 'A', name: 'n', category: '', collections: [], retailPrice: '8900000', stock: { status: 'in_stock', quantity: null }, cover: null };
    expect(siteProductCard({ ...card, compareAtPrice: '11200000', discountPercent: 20 })).toMatchObject({ compareAtPrice: '11200000', discountPercent: 20 });
    expect(siteProductCard({ ...card, compareAtPrice: '<b>', discountPercent: 20 })).toMatchObject({ compareAtPrice: null, discountPercent: null });
    expect(siteProductCard(card)).toMatchObject({ compareAtPrice: null, discountPercent: null });
  });
});
