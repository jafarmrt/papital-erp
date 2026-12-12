// Site review fix 2 (docs/roadmap/V12_SITE_REVIEW_FIX_START_PLAN.md §3.3, owner decision 1): «موجود شد خبرم کن» while the
// shop sends no code to prove a phone or an email («ورود و خرید بدون کد تأیید»), against the mock Storefront API. A guest
// sees no button that cannot work, a signed-in buyer no message reaches gets no hint to prove what cannot be proven, the
// list says the alerts rest, and a buyer whose proven phone still reaches them keeps the button. Run `npm run build`
// first (`npm test` does).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3992;
const KEY = 'test-key-not-a-secret';
const API = `http://127.0.0.1:${PORT}`;
const OUT = 'gift-set-sample';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_STOCK_ALERTS: '1', MOCK_STOCK_ALERTS_REACHABLE: '0' },
    stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `${API}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  process.env.STOREFRONT_SITE_URL = 'https://shop.example';
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler({ ...build, allowedActionOrigins: ['shop.example'] }, 'production');
});

afterAll(() => {
  mock?.kill();
});

const page = async (pathname: string, cookie = '') => {
  const res = await handle(new Request(`http://localhost${pathname}`, { headers: cookie ? { cookie } : {} }));
  return { status: res.status, html: await res.text() };
};
const post = async (pathname: string, fields: Record<string, string>, cookie = '') => {
  const res = await handle(new Request(`http://localhost${pathname}`, {
    method: 'POST', body: new URLSearchParams(fields),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://localhost', ...(cookie ? { cookie } : {}) },
  }));
  return { status: res.status, location: res.headers.get('location') ?? '' };
};
const mockSet = (query: string) => fetch(`${API}/__mock/stock-alerts?${query}`);
const signedIn = async (n: number) => {
  const phone = `0912000${String(7000 + n)}`;
  const made = await fetch(`${API}/api/storefront/v1/auth/register`, {
    method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'خریدار بی کد', phone, password: 'رمز-آزمون-1405', phoneProof: `pp_mock${phone}` }),
  });
  const token = ((await made.json()) as { data: { sessionToken: string } }).data.sessionToken;
  return `sf_session=${token}`;
};
const mainOf = (html: string) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));

describe('«موجود شد خبرم کن» while no code proves a phone or an email', () => {
  it('shows a guest «فعلاً ناموجود» and no button', async () => {
    const main = mainOf((await page(`/p/${OUT}`)).html);
    expect(main).not.toContain('data-stock-alert=');
    expect(main).not.toContain('موجود شد خبرم کن');
    expect(main).toContain('فعلاً ناموجود');
  });

  it('gives a signed-in buyer no message reaches no button and no hint, and the list says the alerts rest', async () => {
    const cookie = await signedIn(1);
    await mockSet('channel=none');
    try {
      const main = mainOf((await page(`/p/${OUT}`, cookie)).html);
      expect(main).not.toContain('data-stock-alert=');
      expect(main).toContain('فعلاً ناموجود');
      expect(main).not.toContain('data-stock-alert-prove');
      const list = mainOf((await page('/account/stock-alerts', cookie)).html);
      expect(list).toContain('خبر موجود شدن فعلاً خاموش است.');
      expect(list).not.toContain('با کد تأیید کنید');
      const refused = await post('/account/stock-alerts', { slug: OUT, intent: 'ask', next: `/p/${OUT}` }, cookie);
      expect(refused.location).toBe('/account/stock-alerts?not-asked=no-way');
      const said = mainOf((await page(refused.location, cookie)).html);
      expect(said).not.toContain('با کد تأیید کنید');
    } finally {
      await mockSet('channel=sms');
    }
  });

  it('keeps the button for a buyer a message still reaches (a phone proven before)', async () => {
    const cookie = await signedIn(2);
    const main = mainOf((await page(`/p/${OUT}`, cookie)).html);
    expect(main).toContain('موجود شد خبرم کن');
  });
});
