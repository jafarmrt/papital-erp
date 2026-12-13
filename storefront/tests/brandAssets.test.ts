// Brand redesign, piece D, and brand book 3.3: the brand book's icons and social card (digital pack 12 v04, milk-white
// ground) stand in until the shop sets its own
// in the ERP, the logo is drawn no smaller than the brand book allows, and the footer writes the motto as the book does.
// Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { DEFAULT_SHARE_IMAGE } from '../app/lib/brand';
import { DEFAULT_HOME_SCREEN_ICON, homeScreenIcon, logoMaskable } from '../app/lib/brandImage.server';

const PORT = 3952;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY },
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

const drawn = async (address: string) => {
  const html = await (await handle(new Request(`http://localhost${address}`))).text();
  return html.slice(0, html.indexOf('window.__reactRouterContext'));
};
const publicFile = (name: string) => readFile(path.join(import.meta.dirname, '../public', name));
const pngSize = (bytes: Buffer) => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });
/** the size a baseline or progressive JPEG gives in its frame header */
function jpegSize(bytes: Buffer) {
  for (let at = 2; at < bytes.length;) {
    const marker = bytes.readUInt16BE(at);
    if (marker === 0xffc0 || marker === 0xffc2) return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

describe('the brand book icons and social card', () => {
  it('are the sizes the brand book gives: the app icons, the home-screen icon, the favicon set and the 1200x630 card', async () => {
    expect(pngSize(await publicFile('pwa/icon-192.png'))).toEqual({ width: 192, height: 192 });
    expect(pngSize(await publicFile('pwa/icon-512.png'))).toEqual({ width: 512, height: 512 });
    expect(pngSize(await publicFile('pwa/icon-maskable-512.png'))).toEqual({ width: 512, height: 512 });
    expect(pngSize(await publicFile('apple-touch-icon.png'))).toEqual({ width: 180, height: 180 });
    const ico = await publicFile('favicon.ico');
    // an icon file: reserved 0, type 1, and its sizes (0 = 256) include 16 and 32
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2)]).toEqual([0, 1]);
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16]);
    expect(sizes).toEqual(expect.arrayContaining([16, 32]));
    expect(jpegSize(await publicFile('og-image.jpg'))).toEqual({ width: DEFAULT_SHARE_IMAGE.width, height: DEFAULT_SHARE_IMAGE.height });
    // the small icon is the three-diamond cluster in milk-white on a lapis tile (brand book 3.3), never the old navy and mist
    const svg = (await publicFile('favicon.svg')).toString('utf8').toLowerCase();
    expect(svg).toContain('#1c3080');
    expect(svg).toContain('#f5eedd');
    expect(svg.match(/<path /g)).toHaveLength(3);
    for (const old of ['#162644', '#e9f1fe', '#1f3f8f']) expect(svg).not.toContain(old);
  });

  it('names them in every page head while the ERP sets no icon', async () => {
    const home = await drawn('/');
    expect(home).toContain('<link rel="icon" href="/favicon.ico" sizes="32x32"/>');
    expect(home).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml"/>');
    expect(home).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png"/>');
    expect(home.match(/rel="apple-touch-icon"/g)).toHaveLength(1);
  });

  it('gives a page with no image of its own the brand book card, with its size, and every page the large card', async () => {
    process.env.STOREFRONT_SITE_URL = 'https://shop.example';
    try {
      const search = await drawn('/search');
      expect(search).toContain('<meta property="og:image" content="https://shop.example/og-image.jpg"/>');
      expect(search).toContain('<meta property="og:image:width" content="1200"/>');
      expect(search).toContain('<meta property="og:image:height" content="630"/>');
      expect(search).toContain('<meta name="twitter:card" content="summary_large_image"/>');
      // a product keeps its own photo, and only one card is named
      const product = await drawn('/p/tile-necklace-sample');
      expect(product.match(/property="og:image"/g)).toHaveLength(1);
      expect(product).toMatch(/<meta property="og:image" content="https:\/\/shop\.example\/media\/[0-9a-f]{64}\.webp"\/>/);
      expect(product).not.toContain('og-image.jpg');
    } finally {
      delete process.env.STOREFRONT_SITE_URL;
    }
  });
});

describe('the home-screen icon and the worker', () => {
  const png = (width: number, height: number) => {
    const bytes = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    bytes.writeUInt32BE(13, 8);
    bytes.write('IHDR', 12, 'latin1');
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return `data:image/png;base64,${bytes.toString('base64')}`;
  };

  it('takes the ERP icon only as a square PNG of 180px or more, else keeps the brand book icon', () => {
    expect(homeScreenIcon('')).toBe(DEFAULT_HOME_SCREEN_ICON);
    expect(homeScreenIcon(`data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`)).toBe(DEFAULT_HOME_SCREEN_ICON);
    expect(homeScreenIcon(png(32, 32))).toBe(DEFAULT_HOME_SCREEN_ICON);
    expect(homeScreenIcon(png(400, 200))).toBe(DEFAULT_HOME_SCREEN_ICON);
    expect(homeScreenIcon(`data:image/webp;base64,${Buffer.from('RIFF0000WEBP').toString('base64')}`)).toBe(DEFAULT_HOME_SCREEN_ICON);
    expect(homeScreenIcon(png(180, 180))).toMatch(/^\/brand\/favicon\?v=[0-9a-f]{12}$/);
    expect(homeScreenIcon(png(512, 512))).toMatch(/^\/brand\/favicon\?v=[0-9a-f]{12}$/);
  });

  it('refreshes the renamed-in-place icon and fonts from the server, and keeps the cached product photos', async () => {
    process.env.STOREFRONT_PWA = '1';
    try {
      const worker = await (await handle(new Request('http://localhost/sw.js'))).text();
      expect(worker).toMatch(/STATIC = 'papital-static-v3'/);
      // product photos are named by their content: a new icon is no reason to fetch them all again
      expect(worker).toMatch(/MEDIA = 'papital-media-v1'/);
      // the install and a missing icon or font ask the server, never the browser's own copy
      expect(worker).toMatch(/new Request\(url, \{ cache: 'reload' \}\)/);
      expect(worker).toMatch(/cache: 'no-cache'/);
      expect(worker).toMatch(/\/fonts\/'\) \|\| path\.startsWith\('\/pwa\/'\)\) \{\s*event\.respondWith\(cacheFirst\(request, STATIC, true\)\)/);
    } finally {
      delete process.env.STOREFRONT_PWA;
    }
  });
});

describe('the logo and the motto', () => {
  it('draws the logo at least 44px high, so the brand book horizontal logo (2.35:1) is never under 96px wide', async () => {
    const header = /<header\b[^]*?<\/header>/.exec(await drawn('/'))?.[0] ?? '';
    const logo = /<img src="\/brand\/logo[^"]*"[^>]*class="([^"]*)"/.exec(header)?.[1] ?? '';
    expect(logo.split(' ')).toEqual(expect.arrayContaining(['h-11', 'sm:h-12', 'lg:h-14']));
    // and a width cap that never squeezes it below that: 44px x 2.35 = 103px fits in max-w-28 (112px)
    expect(logo.split(' ')).toContain('max-w-28');
  });

  it('writes the motto in the footer on its own line, in Doran, with no full stop after it', async () => {
    const footer = /<footer\b[^]*?<\/footer>/.exec(await drawn('/'))?.[0] ?? '';
    const motto = /<p class="mt-3 font-heading text-xl">([^<]*)<\/p>/.exec(footer)?.[1] ?? '';
    expect(motto).not.toBe('');
    expect(motto.endsWith('.')).toBe(false);
    expect(footer).not.toContain(`${motto}.`);
  });
});

describe('the footer logo on lapis (brand book 3.3)', () => {
  const dataUrl = (type: string, bytes: Buffer) => `data:${type};base64,${bytes.toString('base64')}`;
  /** a chunk: length, type, data and an (unchecked) checksum */
  const chunk = (type: string, data: Buffer) => {
    const bytes = Buffer.alloc(12 + data.length);
    bytes.writeUInt32BE(data.length, 0);
    bytes.write(type, 4, 'latin1');
    data.copy(bytes, 8);
    return bytes;
  };
  /** a PNG with the given colour type (byte 25), with or without a tRNS chunk before its image data */
  const png = (colourType: number, transparency = false) => {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(400, 0);
    header.writeUInt32BE(170, 4);
    header[8] = 8;
    header[9] = colourType;
    const bytes = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header),
      ...(colourType === 3 ? [chunk('PLTE', Buffer.alloc(6))] : []), ...(transparency ? [chunk('tRNS', Buffer.alloc(2))] : []),
      chunk('IDAT', Buffer.alloc(4)), chunk('IEND', Buffer.alloc(0)),
    ]);
    return dataUrl('image/png', bytes);
  };

  it('masks only a logo that can be transparent: an SVG, or a PNG with alpha or a transparency chunk', () => {
    expect(logoMaskable(dataUrl('image/svg+xml', Buffer.from('<svg/>')))).toBe(true);
    for (const type of [4, 6]) expect(logoMaskable(png(type)), String(type)).toBe(true);
    for (const type of [0, 2, 3]) expect(logoMaskable(png(type, true)), `${type} with tRNS`).toBe(true);
    // red before: an opaque PNG (a palette one included) or a JPEG was masked into a solid milk-white block
    for (const type of [0, 2, 3]) expect(logoMaskable(png(type)), String(type)).toBe(false);
    expect(logoMaskable(dataUrl('image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0])))).toBe(false);
    expect(logoMaskable('')).toBe(false);
  });

  it('draws the sample shop\'s SVG logo milk-white through the mask, on the lapis footer', async () => {
    const footer = /<footer\b[^]*?<\/footer>/.exec(await drawn('/'))?.[0] ?? '';
    expect(footer).toMatch(/^<footer data-tone="deep" class="[^"]*\bbg-primary\b/);
    expect(footer).toMatch(/<span role="img" aria-label="[^"]+" data-footer-logo="mask" class="[^"]*\bbg-primary-foreground\b[^"]*" style="[^"]*mask:url\(\/brand\/logo\?v=[0-9a-f]{12}\)/);
  });
});
