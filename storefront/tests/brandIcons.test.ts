// Brand redesign, piece D: with an icon set in the ERP, the page names that icon alone for the tab and, when it is a
// square PNG of 180px or more, for the phone's home screen too (the brand book icons stand back). Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3953;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;
let fixtures = '';

beforeAll(async () => {
  // the sample shop, with the brand book's 192px app icon set as the ERP's browser icon
  const sample = path.join(import.meta.dirname, '../mock/sample');
  fixtures = await mkdtemp(path.join(os.tmpdir(), 'brand-icons-'));
  for (const name of ['campaigns.json', 'catalog.json', 'redirects.json', 'settings.json']) await copyFile(path.join(sample, name), path.join(fixtures, name));
  const icon = await readFile(path.join(import.meta.dirname, '../public/pwa/icon-192.png'));
  const brand = JSON.parse(await readFile(path.join(sample, 'brand.json'), 'utf8')) as { logo: string; favicon: string };
  await writeFile(path.join(fixtures, 'brand.json'), JSON.stringify({ ...brand, favicon: `data:image/png;base64,${icon.toString('base64')}` }));
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, FIXTURE_DIR: fixtures },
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

afterAll(async () => {
  mock?.kill();
  if (fixtures) await rm(fixtures, { recursive: true, force: true });
});

describe('an icon set in the ERP', () => {
  it('is the only tab icon, and the home-screen icon when it is a square PNG of 180px or more', async () => {
    const html = await (await handle(new Request('http://localhost/'))).text();
    const head = html.slice(0, html.indexOf('</head>'));
    const icons = [...head.matchAll(/<link rel="icon" href="([^"]+)"/g)].map(match => match[1]);
    expect(icons).toHaveLength(1);
    expect(icons[0]).toMatch(/^\/brand\/favicon\?v=[0-9a-f]{12}$/);
    expect(head).not.toContain('/favicon.ico');
    expect(head).not.toContain('/favicon.svg');
    const touch = [...head.matchAll(/<link rel="apple-touch-icon" href="([^"]+)"/g)].map(match => match[1]);
    expect(touch).toEqual([icons[0]]);
  });
});
