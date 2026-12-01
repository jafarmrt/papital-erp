import { expect, test, type Page } from '@playwright/test';

/**
 * v12 phase 12b (start plan V12_SITE_NEXT_START_PLAN.md §9.3): «اشتراک» on a phone with the site's own script. Where the
 * phone has its own share window it opens with the page's title and clean link instead of the list (a cancel opens
 * nothing; a window that cannot open gives the list); without one, the list offers «کپی پیوند», WhatsApp and Telegram,
 * and Esc closes it. Each share is told to the statistics service by its way.
 */

interface Stubbed { shared: Array<{ title?: string; url?: string }>; events: unknown[][] }

/** a stand-in for the phone's share window and for GA4, set before the page's own script */
async function stub(page: Page, answer: 'shared' | 'cancel' | 'fail' | 'none' | 'cannot') {
  await page.addInitScript((how) => {
    const w = window as unknown as Stubbed & { gtag: (...args: unknown[]) => void };
    w.shared = [];
    w.events = [];
    w.gtag = (...args: unknown[]) => { w.events.push(args); };
    if (how === 'none') {
      Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true });
      return;
    }
    Object.defineProperty(Navigator.prototype, 'share', {
      configurable: true,
      value: (data: { title?: string; url?: string }) => {
        w.shared.push(data);
        if (how === 'shared') return Promise.resolve();
        return Promise.reject(new DOMException('no', how === 'cancel' ? 'AbortError' : 'NotAllowedError'));
      },
    });
    Object.defineProperty(Navigator.prototype, 'canShare', { value: () => how !== 'cannot', configurable: true });
  }, answer);
}

const hydrated = (page: Page) => page.waitForFunction(() => {
  const modules = (window as unknown as { __reactRouterRouteModules?: Record<string, unknown> }).__reactRouterRouteModules;
  return Boolean(modules && Object.keys(modules).length > 1);
});
const box = (page: Page) => page.locator('details[data-share="product"]');
const stubbed = (page: Page) => page.evaluate(() => ({ shared: (window as unknown as Stubbed).shared, events: (window as unknown as Stubbed).events }));

test('the phone\'s own share window opens with the page\'s title and clean link, and the list stays shut', async ({ page }) => {
  await stub(page, 'shared');
  await page.goto('/p/tile-necklace-sample?utm_source=x');
  await hydrated(page);
  await box(page).locator('summary').click();
  await expect.poll(async () => (await stubbed(page)).events.length).toBe(1);
  const seen = await stubbed(page);
  expect(seen.shared).toEqual([{ title: 'گردنبند کاشی نمونه', url: expect.stringMatching(/\/p\/tile-necklace-sample$/) as unknown as string }]);
  expect(seen.events).toEqual([['event', 'share', { method: 'native', content_type: 'product', item_id: 'SAMPLE-1' }]]);
  expect(await box(page).evaluate(el => (el as HTMLDetailsElement).open)).toBe(false);
});

test('a cancelled share window opens nothing, one that cannot open gives the list', async ({ page }) => {
  await stub(page, 'cancel');
  await page.goto('/p/tile-necklace-sample');
  await hydrated(page);
  await box(page).locator('summary').click();
  await expect.poll(async () => (await stubbed(page)).shared.length).toBe(1);
  expect(await box(page).evaluate(el => (el as HTMLDetailsElement).open)).toBe(false);
  expect((await stubbed(page)).events).toEqual([]);

  await stub(page, 'fail');
  await page.reload();
  await hydrated(page);
  await box(page).locator('summary').click();
  await expect(box(page).getByRole('link', { name: 'واتس‌اپ' })).toBeVisible();
});

test('without a share window the list copies the link, tells the copy, and closes with Esc', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await stub(page, 'none');
  await page.goto('/p/tile-necklace-sample');
  await hydrated(page);
  await box(page).locator('summary').click();
  await box(page).getByRole('button', { name: 'کپی پیوند' }).click();
  await expect(box(page).getByRole('button', { name: 'پیوند کپی شد' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/p\/tile-necklace-sample$/);
  expect((await stubbed(page)).events).toEqual([['event', 'share', { method: 'copy', content_type: 'product', item_id: 'SAMPLE-1' }]]);
  await page.keyboard.press('Escape');
  expect(await box(page).evaluate(el => (el as HTMLDetailsElement).open)).toBe(false);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('SUMMARY');
});

test('a browser that cannot share this link gives the list, and a touch elsewhere closes it', async ({ page }) => {
  await stub(page, 'cannot');
  await page.goto('/p/tile-necklace-sample');
  await hydrated(page);
  await box(page).locator('summary').click();
  await expect(box(page).getByRole('link', { name: 'تلگرام' })).toBeVisible();
  expect((await stubbed(page)).shared).toEqual([]);
  await page.locator('h1').click();
  expect(await box(page).evaluate(el => (el as HTMLDetailsElement).open)).toBe(false);
});

test('a list opened before the page\'s script woke stays open when it wakes', async ({ page }) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/assets/*.js', async (route) => { await held; await route.continue(); });
  await page.goto('/p/tile-necklace-sample', { waitUntil: 'domcontentloaded' });
  await box(page).locator('summary').click();
  await expect(box(page).getByRole('link', { name: 'واتس‌اپ' })).toBeVisible();
  release();
  await hydrated(page);
  // the script woke: «کپی پیوند» joins the list, which is still open
  await expect(box(page).getByRole('button', { name: 'کپی پیوند' })).toBeVisible();
  expect(await box(page).evaluate(el => (el as HTMLDetailsElement).open)).toBe(true);
});

test('a copy that fails is said, with the link chosen in its field', async ({ page }) => {
  await stub(page, 'none');
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) }, configurable: true });
  });
  await page.goto('/p/tile-necklace-sample');
  await hydrated(page);
  await box(page).locator('summary').click();
  await box(page).getByRole('button', { name: 'کپی پیوند' }).click();
  await expect(box(page).getByRole('status')).toHaveText('کپی نشد؛ پیوند را از این کادر کپی کنید.');
  await expect(box(page).getByRole('status')).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('INPUT');
  expect((await stubbed(page)).events).toEqual([]);
});

test('the list stays on the phone\'s screen, also beside a long product code', async ({ page }) => {
  await stub(page, 'none');
  await page.goto('/p/tile-necklace-sample');
  await hydrated(page);
  // a long code wraps the row, so the button is on a line of its own
  await page.locator('bdi').filter({ hasText: 'SAMPLE-1' }).evaluate((el) => { el.textContent = 'PAPITAL-NECKLACE-2026-SILVER-0001'; });
  await box(page).locator('summary').click();
  // the row did wrap: the button is below the code
  const code = await page.locator('bdi').filter({ hasText: 'PAPITAL-NECKLACE' }).boundingBox();
  const button = await box(page).locator('summary').boundingBox();
  expect(button!.y).toBeGreaterThan(code!.y + code!.height - 1);
  const list = await box(page).locator('div').first().boundingBox();
  expect(list).not.toBeNull();
  expect(list!.x).toBeGreaterThanOrEqual(0);
  expect(list!.x + list!.width).toBeLessThanOrEqual(360);
});

test('WhatsApp from the keyboard gives the keyboard back to «اشتراک», and a finger that only starts a scroll keeps the list', async ({ page, context }) => {
  await context.route(/^https:\/\/(wa\.me|t\.me)\//, route => route.abort());
  await stub(page, 'none');
  await page.goto('/p/tile-necklace-sample');
  await hydrated(page);
  await box(page).locator('summary').click();
  // a touch outside that the browser takes as a scroll (pointerdown, then cancelled) leaves the list open
  await page.locator('h1').dispatchEvent('pointerdown');
  await page.locator('h1').dispatchEvent('pointercancel');
  expect(await box(page).evaluate(el => (el as HTMLDetailsElement).open)).toBe(true);
  const popup = page.waitForEvent('popup');
  await box(page).getByRole('link', { name: 'واتس‌اپ' }).focus();
  await page.keyboard.press('Enter');
  await (await popup).close();
  expect(await box(page).evaluate(el => (el as HTMLDetailsElement).open)).toBe(false);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('SUMMARY');
  expect((await stubbed(page)).events).toEqual([['event', 'share', { method: 'whatsapp', content_type: 'product', item_id: 'SAMPLE-1' }]]);
});
