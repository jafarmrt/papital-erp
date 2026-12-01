import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { MOCK_PORT, SITE_BASE_URL, SITE_E2E_MEDIA_DIR, SITE_MOCK_URL, SITE_PORT } from './e2e-storefront/support';

/**
 * v12 phase 10 (launch pack part 8, start plan §7.4): the shop site's purchase in a real phone-sized browser, 360 pixels
 * wide, from the product to the second receipt, against the site's mock Storefront API (storefront/mock/mockApi.mjs).
 * The site runs as on the server (`node storefront/server.mjs` over its production build, `npx react-router build` in
 * storefront/ first). Run with `npm run test:e2e:storefront`; the ERP's own browser run is playwright.config.ts. v12 phase
 * 12a adds the list filters' panel (listFilters360.spec.ts), 12b the share button (share360.spec.ts), 12c the hearts and
 * «اخیراً دیده‌اید» (wishlist360.spec.ts), 12d «موجود شد خبرم کن» (stockAlerts360.spec.ts), 12e «نظر خریداران» (reviews360.spec.ts).
 */
// the mock's own key, made up here; nothing real is ever reached
const MOCK_KEY = 'e2e-site-key-not-a-secret';

// the sample catalog names its photos by content hash but carries none: each gets a 1x1 picture (MOCK_MEDIA_DIR), so a
// missing photo is not taken for a broken page
const TINY_WEBP = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=', 'base64');
// one fixed folder of this run's own (writing the same bytes again from a worker or a test listing is harmless), removed
// by the global teardown
const MEDIA_DIR = SITE_E2E_MEDIA_DIR;
fs.mkdirSync(MEDIA_DIR, { recursive: true });
const catalog = fs.readFileSync(path.join(import.meta.dirname, 'storefront/mock/sample/catalog.json'), 'utf8');
for (const hash of new Set(catalog.match(/[0-9a-f]{64}/g) ?? [])) {
  fs.writeFileSync(path.join(MEDIA_DIR, `${hash}.webp`), TINY_WEBP);
  fs.writeFileSync(path.join(MEDIA_DIR, `${hash}-thumb.webp`), TINY_WEBP);
}

export default defineConfig({
  testDir: './e2e-storefront',
  outputDir: 'test-results/storefront',
  globalTeardown: './e2e-storefront/global-teardown.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/storefront' }]] : 'list',
  use: {
    baseURL: SITE_BASE_URL,
    locale: 'fa-IR',
    timezoneId: 'Asia/Tehran',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // a phone (touch, mobile layout) at the narrowest width the site is made for
    { name: 'phone-360', use: { ...devices['Pixel 5'], viewport: { width: 360, height: 740 } } },
  ],
  webServer: [
    {
      command: 'node storefront/mock/mockApi.mjs',
      url: `${SITE_MOCK_URL}/__mock/last`,
      timeout: 30_000,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
      // ordering on, with the shop's card and Sheba number; no SMS code, so a guest orders as in «حالت بی پیامک»; v12
      // phase 12c: «علاقه‌مندی‌ها» on, so every page is tried with its hearts
      env: { MOCK_PORT: String(MOCK_PORT), MOCK_API_KEY: MOCK_KEY, MOCK_ORDERING: '1', MOCK_SMS_LOGIN: '0', MOCK_WISHLIST: '1', MOCK_STOCK_ALERTS: '1', MOCK_REVIEWS: '1', MOCK_MEDIA_DIR: MEDIA_DIR },
    },
    {
      command: 'node storefront/server.mjs',
      url: `${SITE_BASE_URL}/healthz`,
      timeout: 30_000,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
      env: {
        NODE_ENV: 'production',
        STOREFRONT_PORT: String(SITE_PORT),
        STOREFRONT_HOST: '127.0.0.1',
        STOREFRONT_API_URL: `${SITE_MOCK_URL}/api/storefront/v1`,
        STOREFRONT_API_KEY: MOCK_KEY,
        STOREFRONT_SITE_URL: SITE_BASE_URL,
        // the robot trap's least time on a form: a test fills a form faster than a person
        STOREFRONT_FORM_MIN_SECONDS: '0',
      },
    },
  ],
});
