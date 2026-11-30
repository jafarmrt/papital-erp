// v12 phase 10 (launch pack review): while the site takes no orders, the product page asks nothing of the buyer's group
// (it has no count to cap). Run `npm run build` first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3932;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '0' },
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

const pricesAsked = async () => ((await (await fetch(`http://127.0.0.1:${PORT}/__mock/prices-asked`)).json()) as { count: number }).count;

describe('the product page while the site takes no orders', () => {
  it('shows no count and asks nothing of a signed-in buyer\'s group', async () => {
    const res = await handle(new Request('http://localhost/p/tile-necklace-sample', { headers: { cookie: 'sf_session=signed-in-session-01' } }));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).not.toContain('id="add-quantity"');
    expect(await pricesAsked()).toBe(0);
  });
});
