// v12 phase 10g, part 2: when the ERP answers the notices with 404 (the site switched off, or an ERP not yet updated), every page comes without a notice, never with an
// error, and the ERP is not asked again on every page. Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3948;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_NOTICES: 'missing' },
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

describe('notices when the ERP answers 404', () => {
  it('serves every page without a notice, and asks the ERP once in a while, not on every page', async () => {
    for (const pathname of ['/', '/products', '/about']) {
      const res = await handle(new Request(`http://localhost${pathname}`));
      expect(res.status, pathname).toBe(200);
      const page = await res.text();
      expect(page).not.toContain('data-notice-bar');
      expect(page).toContain('<header');
    }
    const reads = await fetch(`http://127.0.0.1:${PORT}/__mock/notice-reads`).then(res => res.json()) as { reads: number };
    expect(reads.reads).toBe(1);
  });
});
