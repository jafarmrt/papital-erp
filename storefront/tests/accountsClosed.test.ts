// v12 (owner's report of 10 Azar 1405): the ERP opens accounts only while the site takes orders, and a sign-up then
// met a bare «پیدا نشد». With ordering off the account pages and the wholesale form say the accounts are closed and link
// the shop. Against the mock Storefront API with ordering off. Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3981;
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

const page = async (pathname: string) => {
  const res = await handle(new Request(`http://localhost${pathname}`));
  return { status: res.status, html: await res.text() };
};

describe('account pages while the site takes no orders', () => {
  it('say the accounts are closed and link the shop, with no form, instead of the ERP\'s bare not-found message', async () => {
    for (const pathname of ['/account/sign-in', '/account/sign-up', '/account/forgot-password', '/wholesale', '/account/set-password']) {
      const { status, html } = await page(pathname);
      expect(status, pathname).toBe(200);
      expect(html, pathname).toContain('ساختن حساب و ورود به حساب فعلاً بسته است');
      expect(html, pathname).toContain('href="/contact"');
      expect(html, pathname).not.toContain('name="password"');
      expect(html, pathname).not.toContain('name="phone"');
      expect(html, pathname).not.toContain('name="contact"');
    }
  });

  it('sends a signed-in buyer\'s account page to the closed notice instead of an error', async () => {
    const res = await handle(new Request('http://localhost/account', { headers: { cookie: 'sf_session=sb_test-session-value' } }));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/account/sign-in');
  });

  it('turns the ERP\'s bare not-found answer of a form posted from an older page into the closed sentence', async () => {
    const { accountCall } = await import('../app/lib/account.server');
    const { ACCOUNTS_CLOSED } = await import('../app/lib/accountsClosed');
    const answer = await accountCall(new Request('http://localhost/account/sign-up'), 'POST', '/auth/register', { name: 'x', phone: '09120000000', password: 'y' });
    expect(answer.status).toBe(404);
    expect(answer.error).toBe(ACCOUNTS_CLOSED);
    expect(answer.code).toBe('STOREFRONT_ACCOUNTS_CLOSED');
  });
});
