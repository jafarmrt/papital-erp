// Site design piece 17 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.13): «فیلم کوتاه». What the site keeps of the
// part, how it draws it (the poster alone until play, silent and over again only when asked), and the video's own
// address, which passes the browser's `Range` to the ERP and back (run `npm run build` first, against the mock).
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequestHandler, createRoutesStub, type ServerBuild } from 'react-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sitePageSection } from '../app/lib/pages';
import { PageVideoProvider, PageMediaProvider, previewMediaPath, previewVideoPath } from '../app/lib/pageMedia';
import { PageSections } from '../app/components/PageSections';
import { playSilentLoop } from '../app/lib/silentLoop';

const V = 'c'.repeat(64);
const P = 'd'.repeat(64);
const part = (over: Record<string, unknown> = {}) => ({
  kind: 'video', background: 'white', title: 'کارگاه ما', caption: 'ساختن یک کاسه', silentLoop: false,
  video: { sha256: V, width: 1920, height: 1080 }, poster: { sha256: P, width: 1600, height: 900, alt: '', thumb: true }, ...over,
});
const draw = (raw: unknown[], token = '') => {
  const sections = raw.flatMap(entry => sitePageSection(entry) ?? []);
  const body = () => createElement(PageSections, { sections, shipping: null, header: null, keepHeader: true });
  const inPreview = () => createElement(PageMediaProvider, { value: previewMediaPath(token) }, createElement(PageVideoProvider, { value: previewVideoPath(token) }, body()));
  const Stub = createRoutesStub([{ path: '/', Component: token ? inPreview : body }]);
  return renderToStaticMarkup(createElement(Stub, { initialEntries: ['/'] }));
};

describe('a short video part on the site', () => {
  it('keeps the video by its key with its poster, one line under it, and silent looping only when it is asked', () => {
    const kept = sitePageSection(part({ caption: '  ساختن\nیک کاسه ', silentLoop: 'yes' }));
    expect(kept).toMatchObject({ kind: 'video', title: 'کارگاه ما', caption: 'ساختن یک کاسه', silentLoop: false, video: { sha256: V, width: 1920, height: 1080 } });
    expect(sitePageSection(part({ silentLoop: true }))).toMatchObject({ silentLoop: true });
    // no poster, or a video not named by a key, is no part
    expect(sitePageSection(part({ poster: null }))).toBeNull();
    expect(sitePageSection(part({ video: { sha256: 'https://example.com/a.mp4' } }))).toBeNull();
    expect(sitePageSection(part({ video: null }))).toBeNull();
    expect(sitePageSection(part({ video: { sha256: V, width: -1, height: 'x' } }))).toMatchObject({ video: { sha256: V, width: null, height: null } });
  });

  it('draws the poster until play, reads nothing of the video before, and has the browser\'s controls', () => {
    const html = draw([part()]);
    const tag = /<video[^>]*>/.exec(html)?.[0] ?? '';
    expect(tag).toContain('controls=""');
    expect(tag).toContain('preload="none"');
    expect(tag).toContain('playsInline=""');
    expect(tag).toContain(`poster="/media/${P}.webp"`);
    expect(tag).toContain('width="1920"');
    expect(tag).toContain('aria-label="کارگاه ما"');
    expect(tag).not.toContain('loop');
    expect(tag).not.toContain('autoplay');
    expect(html).toContain(`<source src="/media/video/${V}.mp4" type="video/mp4"/>`);
    expect(html).toMatch(/<h2[^>]*>کارگاه ما<\/h2>/);
    expect(html).toMatch(/<figcaption[^>]*>ساختن یک کاسه<\/figcaption>/);
  });

  it('is silent and starts over when asked to loop, and reads a preview\'s video under its key', () => {
    const tag = /<video[^>]*>/.exec(draw([part({ silentLoop: true, title: '', caption: '' })]))?.[0] ?? '';
    expect(tag).toContain('loop=""');
    expect(tag).toContain('aria-label="فیلم کوتاه"');
    expect(tag).not.toContain('autoplay');
    const preview = draw([part()], 'Ab3_dE5-gH7jK9mN1pQ3sT5vX7zB9dF1hJ3lM5oP7rS');
    expect(preview).toContain(`src="/preview/Ab3_dE5-gH7jK9mN1pQ3sT5vX7zB9dF1hJ3lM5oP7rS/video/${V}.mp4"`);
    expect(preview).toContain(`poster="/preview/Ab3_dE5-gH7jK9mN1pQ3sT5vX7zB9dF1hJ3lM5oP7rS/media/${P}.webp"`);
  });
});

const PORT = 3937;
const KEY = 'test-key-not-a-secret';
const TOKEN = 'Ab3_dE5-gH7jK9mN1pQ3sT5vX7zB9dF1hJ3lM5oP7rS';
const OTHER = 'Zz9_yX7-wV5uT3sR1qP9oN7mL5kJ3iH1gF9eD7cB5aA';
const BYTES = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
let mock: ChildProcess;
let folder = '';
let handle: (request: Request) => Promise<Response>;

describe('the address of a video', () => {
  beforeAll(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'video-'));
    await writeFile(path.join(folder, `${V}.mp4`), BYTES);
    mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
      env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_MEDIA_DIR: folder, MOCK_PREVIEWS: JSON.stringify({ [TOKEN]: { slug: 'x', title: 'x', sections: [] } }) },
      stdio: 'pipe',
    });
    await new Promise<void>((resolve, reject) => { mock.stdout?.on('data', () => resolve()); mock.on('error', reject); });
    process.env.STOREFRONT_API_URL = `http://127.0.0.1:${PORT}/api/storefront/v1`;
    process.env.STOREFRONT_API_KEY = KEY;
    process.env.STOREFRONT_SITE_URL = 'https://shop.example';
    handle = createRequestHandler(await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild, 'production');
  });
  afterAll(async () => {
    mock?.kill();
    if (folder) await rm(folder, { recursive: true, force: true });
  });
  const ask = (pathname: string, headers: Record<string, string> = {}) => handle(new Request(`http://localhost${pathname}`, { headers }));

  it('answers the whole video, and a range of it with 206, kept long since its name is its content', async () => {
    const whole = await ask(`/media/video/${V}.mp4`);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('video/mp4');
    expect(whole.headers.get('accept-ranges')).toBe('bytes');
    expect(whole.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(whole.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await whole.arrayBuffer()).equals(BYTES)).toBe(true);
    const part = await ask(`/media/video/${V}.mp4`, { Range: 'bytes=100-199' });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 100-199/1000');
    expect(part.headers.get('content-length')).toBe('100');
    expect(Buffer.from(await part.arrayBuffer()).equals(BYTES.subarray(100, 200))).toBe(true);
    expect((await ask(`/media/video/${V}.mp4`, { Range: 'bytes=5000-' })).status).toBe(416);
  });

  it('is the same 404 for a video the ERP does not have and for any other name', async () => {
    expect((await ask(`/media/video/${'e'.repeat(64)}.mp4`)).status).toBe(404);
    expect((await ask(`/media/video/${V}.webm`)).status).toBe(404);
    expect((await ask('/media/video/..%2Fsecret.mp4')).status).toBe(404);
  });

  it('reads a preview\'s video under its key alone, kept nowhere', async () => {
    const res = await ask(`/preview/${TOKEN}/video/${V}.mp4`, { Range: 'bytes=0-9' });
    expect(res.status).toBe(206);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect((await ask(`/preview/${OTHER}/video/${V}.mp4`)).status).toBe(404);
    expect((await ask(`/preview/not-a-key/video/${V}.mp4`)).status).toBe(404);
  });
});

describe('a silent looping video playing by itself', () => {
  const fake = () => {
    const listeners = new Map<string, () => void>();
    const video = {
      muted: false, paused: true, plays: 0,
      play() { this.plays += 1; this.paused = false; return Promise.resolve(); },
      // as a browser does: the event comes later, on its own
      pause() { this.paused = true; queueMicrotask(() => listeners.get('pause')?.()); },
      addEventListener: (type: string, fn: () => void) => { listeners.set(type, fn); },
      removeEventListener: (type: string) => { listeners.delete(type); },
      fire: (type: string) => listeners.get(type)?.(),
      listening: () => listeners.size,
    };
    let seen: (inView: boolean) => void = () => undefined;
    let watching = false;
    const watch = (callback: (inView: boolean) => void) => { seen = callback; watching = true; return () => { watching = false; }; };
    let hidden = false;
    let shown: () => void = () => undefined;
    const page = { hidden: () => hidden, onShow: (listener: () => void) => { shown = listener; return () => { shown = () => undefined; }; } };
    const setHidden = (value: boolean) => { hidden = value; if (!value) shown(); };
    return { video, watch, page, setHidden, view: (inView: boolean) => seen(inView), watching: () => watching };
  };
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));

  it('plays silently in view and pauses out of it, and lets go when it is no longer drawn', async () => {
    const { video, watch, page, view, watching } = fake();
    const stop = playSilentLoop(video, watch, false, page);
    expect(video.muted).toBe(true);
    view(false);
    expect(video.plays).toBe(0);
    view(true);
    expect(video.paused).toBe(false);
    view(false);
    await tick();
    expect(video.paused).toBe(true);
    view(true);
    expect(video.plays).toBe(2);
    stop();
    expect(watching()).toBe(false);
    expect(video.listening()).toBe(0);
  });

  it('never starts again by itself once the visitor paused it or turned its sound on', async () => {
    const paused = fake();
    playSilentLoop(paused.video, paused.watch, false, paused.page);
    paused.view(true);
    paused.video.paused = true;
    paused.video.fire('pause');
    paused.view(false);
    paused.view(true);
    expect(paused.video.plays).toBe(1);
    const loud = fake();
    playSilentLoop(loud.video, loud.watch, false, loud.page);
    loud.view(true);
    loud.video.muted = false;
    loud.video.fire('volumechange');
    loud.view(false);
    await tick();
    expect(loud.video.paused).toBe(false);
  });

  it('does nothing by itself for a visitor who asked for less motion', () => {
    const { video, watch, page, view, watching } = fake();
    playSilentLoop(video, watch, true, page);
    view(true);
    expect(video.plays).toBe(0);
    expect(watching()).toBe(false);
    expect(video.muted).toBe(false);
  });

  it('takes a pause the browser made on a hidden page for no one\'s, and plays again when the page shows', async () => {
    const { video, watch, page, view, setHidden } = fake();
    playSilentLoop(video, watch, false, page);
    view(true);
    setHidden(true);
    video.paused = true;
    video.fire('pause');
    setHidden(false);
    expect(video.paused).toBe(false);
    expect(video.plays).toBe(2);
    // out of view meanwhile: it waits until it is seen
    view(false);
    await tick();
    setHidden(true);
    setHidden(false);
    expect(video.plays).toBe(2);
  });
});
