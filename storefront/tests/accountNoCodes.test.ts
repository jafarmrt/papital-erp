// v12 «ورود بی کد»: with no code way (the owner's switch «ورود و خرید بدون کد تأیید», or neither SMS nor email set up)
// the sign-in is the password form, and a forgotten password leads to the shop, whose colleague makes a set-password
// link. Against the mock Storefront API with SMS and email sign-in off. Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';

const PORT = 3979;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1', MOCK_SMS_LOGIN: '0', MOCK_EMAIL_LOGIN: '0' },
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

describe('account pages with no code way', () => {
  it('shows the password form with the forgotten-password link, which sends the buyer to the shop', async () => {
    const signIn = await page('/account/sign-in');
    expect(signIn.status).toBe(200);
    expect(signIn.html).not.toContain('فرستادن کد ورود');
    expect(signIn.html).toContain('ورود با رمز');
    expect(signIn.html).toContain('href="/account/forgot-password"');
    const forgot = await page('/account/forgot-password');
    expect(forgot.html).toContain('با فروشگاه تماس بگیرید');
    expect(forgot.html).toContain('href="/contact"');
    expect(forgot.html).not.toContain('name="contact"');
  });

  it('makes the account with the phone, the name and the password on one form, with no code step', async () => {
    const signUp = await page('/account/sign-up');
    expect(signUp.html).not.toContain('فرستادن کد تأیید');
    expect(signUp.html).toContain('name="phone"');
    expect(signUp.html).toContain('name="password"');
    expect(signUp.html).toContain('ساختن حساب');
  });
});
