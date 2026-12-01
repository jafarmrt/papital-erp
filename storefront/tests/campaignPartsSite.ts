// Site design piece 11: the site drawn against the mock with a campaign page's «بستهٔ بخش‌ها» (MOCK_CAMPAIGN_PARTS), shared
// by `campaignParts.test.ts`, `campaignPartsFirst.test.ts` and `campaignPartsEmpty.test.ts`. One site per test file: the site keeps the ERP's answers by
// their path, so a second mock in the same file would not be asked. Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { expect } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

export const KEY = 'test-key-not-a-secret';
export const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
export const PARTS = [
  // a part that titles itself: on a campaign page it must not take the page's h1
  { kind: 'hero', background: 'white', title: 'هدیه‌های این شب', text: 'از کارگاه پاپیتال', image: null },
  { kind: 'text', background: 'white', doc: doc('آمادهٔ هدیه می‌رسد') },
  { kind: 'products', background: 'cream', title: 'ست‌های هدیه', collection: '', products: ['gift-set-sample'] },
  // a row with no title is drawn, but is no group
  { kind: 'products', background: 'white', title: '', collection: '', products: ['tile-necklace-sample'] },
  { kind: 'products', background: 'white', title: 'هدیه تا یک میلیون تومان', collection: '', products: ['tile-earrings-sample'] },
  // a row whose products are all gone is not drawn, so it is no group either
  { kind: 'products', background: 'white', title: 'ردیف خالی', collection: '', products: [] },
  { kind: 'faq', background: 'white', title: 'پرسش‌های پرتکرار', items: [{ question: 'کی می‌رسد؟', answer: 'سه روز کاری' }] },
  // a part the site does not know: left out
  { kind: 'rocket', background: 'white' },
];
export const mocks: ChildProcess[] = [];

export async function site(port: number, parts: object | null): Promise<(address: string) => Promise<string>> {
  const mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(port), MOCK_API_KEY: KEY, ...(parts ? { MOCK_CAMPAIGN_PARTS: JSON.stringify(parts) } : {}) },
    stdio: 'pipe',
  });
  mocks.push(mock);
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `http://127.0.0.1:${port}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  process.env.STOREFRONT_SITE_URL = 'https://shop.example';
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  const handle = createRequestHandler(build, 'production');
  return async (address) => {
    const res = await handle(new Request(`http://localhost${address}`));
    expect(res.status).toBe(200);
    const html = await res.text();
    return html.slice(0, html.indexOf('window.__reactRouterContext'));
  };
}

export const stopMocks = () => { for (const mock of mocks) mock.kill(); };
