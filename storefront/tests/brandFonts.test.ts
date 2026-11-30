// Brand redesign, piece B: the Doran files are read from a folder on the server (never from this public repository) and
// served only under their known names; a missing file is a plain 404, the page names only the faces that are there, and
// the titles fall back to Vazirmatn. Run `npm run build` first.
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { BRAND_FONT_FILES, brandFontFaces } from '../app/lib/brandFonts.server';

let handle: (request: Request) => Promise<Response>;
let dir = '';
const MEDIUM = 'DoranClassicDotsFaNum-Medium.woff2';
const get = (address: string, headers: Record<string, string> = {}) => handle(new Request(`http://localhost${address}`, { headers }));

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'brand-fonts-'));
  await writeFile(path.join(dir, MEDIUM), 'not-really-a-font-1');
  // a file beside the known ones that must never be served
  await writeFile(path.join(dir, 'secret.txt'), 'never served');
  process.env.STOREFRONT_BRAND_FONT_DIR = dir;
  process.env.STOREFRONT_API_KEY = 'test-key-not-a-secret';
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler(build, 'production');
});

afterAll(async () => {
  delete process.env.STOREFRONT_BRAND_FONT_DIR;
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('brand fonts from the server folder', () => {
  it('serves a known file that is there, as a font the browser keeps a day', async () => {
    const response = await get(`/brand-fonts/${MEDIUM}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('font/woff2');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=86400');
    expect(response.headers.get('ETag')).toMatch(/^"[0-9a-f]{32}"$/);
    expect(await response.text()).toBe('not-really-a-font-1');
  });

  it('answers 304 to the same version and the new bytes once the owner swaps the file', async () => {
    const etag = (await get(`/brand-fonts/${MEDIUM}`)).headers.get('ETag') ?? '';
    const same = await get(`/brand-fonts/${MEDIUM}`, { 'If-None-Match': etag });
    expect(same.status).toBe(304);
    expect(await same.text()).toBe('');
    await writeFile(path.join(dir, MEDIUM), 'not-really-a-font-final');
    const later = new Date(Date.now() + 5000);
    await utimes(path.join(dir, MEDIUM), later, later);
    const swapped = await get(`/brand-fonts/${MEDIUM}`, { 'If-None-Match': etag });
    expect(swapped.status).toBe(200);
    expect(swapped.headers.get('ETag')).not.toBe(etag);
    expect(await swapped.text()).toBe('not-really-a-font-final');
  });

  it('reads If-None-Match weakly, as a list, and as *', async () => {
    const etag = (await get(`/brand-fonts/${MEDIUM}`)).headers.get('ETag') ?? '';
    for (const header of [`W/${etag}`, `"other", ${etag}`, '*']) {
      expect((await get(`/brand-fonts/${MEDIUM}`, { 'If-None-Match': header })).status, header).toBe(304);
    }
    expect((await get(`/brand-fonts/${MEDIUM}`, { 'If-None-Match': '"other"' })).status).toBe(200);
  });

  it('reads the file again when only its time changes (same size)', async () => {
    await writeFile(path.join(dir, MEDIUM), 'not-really-a-font-AAAA');
    const first = await get(`/brand-fonts/${MEDIUM}`);
    expect(await first.text()).toBe('not-really-a-font-AAAA');
    await writeFile(path.join(dir, MEDIUM), 'not-really-a-font-BBBB');
    const later = new Date(Date.now() + 60_000);
    await utimes(path.join(dir, MEDIUM), later, later);
    const second = await get(`/brand-fonts/${MEDIUM}`);
    expect(second.headers.get('Content-Length')).toBe(String('not-really-a-font-BBBB'.length));
    expect(await second.text()).toBe('not-really-a-font-BBBB');
  });

  it('is a plain 404 for a known file that is missing, an unknown name, or a way out of the folder', async () => {
    expect((await get('/brand-fonts/DoranClassicDotsFaNum-Bold.woff2')).status).toBe(404);
    expect((await get('/brand-fonts/secret.txt')).status).toBe(404);
    expect((await get('/brand-fonts/..%2Fsecret.txt')).status).toBe(404);
    expect((await get(`/brand-fonts/${encodeURIComponent(`../${path.basename(dir)}/${MEDIUM}`)}`)).status).toBe(404);
  });

  // Windows answers a path under a file with ENOENT, not ENOTDIR; CI and the server are Linux
  it.skipIf(process.platform === 'win32')('says once in the log when the folder cannot be read for another reason than a missing file', async () => {
    const notAFolder = path.join(dir, 'secret.txt');
    process.env.STOREFRONT_BRAND_FONT_DIR = notAFolder;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect((await get(`/brand-fonts/${MEDIUM}`)).status).toBe(404);
      expect((await get(`/brand-fonts/${MEDIUM}`)).status).toBe(404);
      const lines = log.mock.calls.map(call => String(call[0])).filter(line => line.includes(MEDIUM));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('ENOTDIR');
    } finally {
      log.mockRestore();
      process.env.STOREFRONT_BRAND_FONT_DIR = dir;
    }
  });

  it('says so in the log when a folder sits at a font name', async () => {
    const name = 'DoranClassicDotsFaNum-ExtraBold.woff2';
    await mkdir(path.join(dir, name));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect((await get(`/brand-fonts/${name}`)).status).toBe(404);
      expect(log.mock.calls.map(call => String(call[0])).filter(line => line.includes(name))).toHaveLength(1);
    } finally {
      log.mockRestore();
      await rm(path.join(dir, name), { recursive: true });
    }
  });

  it('is a 404 for every name when the folder is not there, and says nothing in the log', async () => {
    process.env.STOREFRONT_BRAND_FONT_DIR = path.join(dir, 'missing');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      for (const name of BRAND_FONT_FILES) expect((await get(`/brand-fonts/${name}`)).status).toBe(404);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      process.env.STOREFRONT_BRAND_FONT_DIR = dir;
    }
  });
});

describe('the faces a page names', () => {
  it('are only the files on the server, each with its weight and its version in the address', async () => {
    await writeFile(path.join(dir, MEDIUM), 'not-really-a-font-faces');
    const faces = await brandFontFaces();
    expect(faces.split('\n')).toHaveLength(1);
    expect(faces).toMatch(new RegExp(`@font-face \\{ font-family: 'Doran'; src: url\\('/brand-fonts/${MEDIUM}\\?v=[0-9a-f]{12}'\\) format\\('woff2'\\); font-weight: 500; font-display: swap; \\}`));
    // the address the face names is served: the file, under the version it carries
    const address = /url\('([^']+)'\)/.exec(faces)?.[1] ?? '';
    const served = await get(address);
    expect(served.status).toBe(200);
    const version = new URL(address, 'http://localhost').searchParams.get('v') ?? 'none';
    expect(served.headers.get('ETag')?.startsWith(`"${version}`)).toBe(true);
    expect(await served.text()).toBe('not-really-a-font-faces');
    // the version is the file's, so a swapped file has a new address
    await writeFile(path.join(dir, MEDIUM), 'not-really-a-font-faces-final');
    const later = new Date(Date.now() + 120_000);
    await utimes(path.join(dir, MEDIUM), later, later);
    expect(await brandFontFaces()).not.toBe(faces);
  });

  it('are none when the folder is not there, so the browser asks for nothing', async () => {
    process.env.STOREFRONT_BRAND_FONT_DIR = path.join(dir, 'missing');
    try {
      expect(await brandFontFaces()).toBe('');
    } finally {
      process.env.STOREFRONT_BRAND_FONT_DIR = dir;
    }
  });
});

describe('the built stylesheet', () => {
  it('names Doran only as the title family (its faces come with the page), and never ships a Doran file', async () => {
    const assets = path.join(import.meta.dirname, '../build/client/assets');
    const css = (await Promise.all((await readdir(assets)).filter(name => name.endsWith('.css')).map(name => readFile(path.join(assets, name), 'utf8')))).join('\n');
    expect(css).not.toContain('/brand-fonts/');
    expect(css).toMatch(/--font-heading:\s*["']?Doran["']?,\s*["']?Vazirmatn/);
    // no font file of the licensed face may be in the build or the repository's site folders (git ignores such files too)
    const everything = async (folder: string): Promise<string[]> => (await readdir(folder, { recursive: true })).map(String);
    for (const folder of ['../build/client', '../public', '../app']) {
      expect((await everything(path.join(import.meta.dirname, folder))).filter(name => /doran.*\.(woff2?|ttf|otf)$/i.test(path.basename(name))), folder).toEqual([]);
    }
  });
});
