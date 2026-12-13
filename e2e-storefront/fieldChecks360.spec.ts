import { expect, test, type Page } from '@playwright/test';

/**
 * Site review fix 3b (ر۲): «دیدن روش‌ها و هزینهٔ ارسال» pressed with the checkout form empty, on a 360-pixel phone. With
 * the site's script, the browser's own bubble (English on most phones, under the sticky header) gives way to Persian
 * words under the first empty field, which is in sight below the header and has the focus; the words go with the first
 * letter. Without the script, the browser's own check still keeps the form from going.
 */

/** one of the sample's products in this browser's cart, and its checkout open */
async function toCheckout(page: Page) {
  await page.goto('/p/tile-necklace-sample');
  await page.getByRole('button', { name: 'افزودن به سبد' }).first().click();
  await expect(page).toHaveURL(/\/cart$/);
  await page.goto('/checkout');
  await expect(page.locator('[name="buyerName"]')).toBeVisible();
}

test('an empty checkout says in Persian, under the field and in sight, what is missing', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(`page error: ${error.message}`));
  await toCheckout(page);
  await page.waitForFunction(() => {
    const modules = (window as unknown as { __reactRouterRouteModules?: Record<string, unknown> }).__reactRouterRouteModules;
    return Boolean(modules && Object.keys(modules).length > 1);
  });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.getByRole('button', { name: 'دیدن روش‌ها و هزینهٔ ارسال' }).click();
  await expect(page).toHaveURL(/\/checkout$/);

  const name = page.locator('[name="buyerName"]');
  const words = page.locator('[data-field-check-words]').first();
  await expect(words).toHaveText('این را بنویسید.');
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  expect((await name.getAttribute('aria-describedby'))?.split(' ')).toContain(await words.getAttribute('id'));
  // the field is below the sticky header and inside the screen, its words just under it
  const place = await page.evaluate(() => {
    const field = document.querySelector('[name="buyerName"]')!.getBoundingClientRect();
    const header = document.querySelector('[data-site-header]')!.getBoundingClientRect();
    const note = document.querySelector('[data-field-check-words]')!.getBoundingClientRect();
    return { top: field.top, bottom: field.bottom, header: header.bottom, height: window.innerHeight, note: note.top };
  });
  expect(place.top).toBeGreaterThanOrEqual(place.header);
  expect(place.bottom).toBeLessThanOrEqual(place.height);
  expect(place.note).toBeGreaterThanOrEqual(place.bottom);
  // every empty required field is marked, in the site's error colour (brand book 3.3: lacquer red #a53b2a)
  expect(await page.locator('[data-field-check-words]').count()).toBeGreaterThan(1);
  const red = await name.evaluate(field => getComputedStyle(field).borderTopColor);
  expect(red).toBe('rgb(165, 59, 42)');

  // the first letter takes the words away, and the field is no longer refused
  const shown = await words.getAttribute('id');
  await name.fill('خ');
  await expect(page.locator(`#${shown}`)).toHaveCount(0);
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  expect(problems).toEqual([]);
});

test('without the script the browser itself keeps an empty checkout from going', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 360, height: 740 }, locale: 'fa-IR' });
  const page = await context.newPage();
  await toCheckout(page);
  const sent: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') sent.push(request.url()); });
  await page.getByRole('button', { name: 'دیدن روش‌ها و هزینهٔ ارسال' }).click();
  await page.waitForTimeout(500);
  expect(sent).toEqual([]);
  await expect(page).toHaveURL(/\/checkout$/);
  expect(await page.locator('[name="buyerName"]').evaluate(field => (field as HTMLInputElement).validity.valueMissing)).toBe(true);
  await expect(page.locator('[data-field-check-words]')).toHaveCount(0);
  await context.close();
});
