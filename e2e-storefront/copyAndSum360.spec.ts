import { expect, test, type Page } from '@playwright/test';

/**
 * Site review fix 3c (ر۳، ر۴): «ثبت سفارش» shows the items' sum before the methods are quoted, and the order's page has
 * «کپی» beside the card, the Sheba number and the amount, which puts Latin digits with no separator on the clipboard.
 * On a 360-pixel phone and on a 1280-pixel desktop, with nothing scrolling sideways.
 */

const latin = (value: string) => value.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));

async function noSideScroll(page: Page, where: string) {
  const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(size.scroll, `${where}: the page scrolls sideways`).toBeLessThanOrEqual(size.client);
}

async function orderAndCopy(page: Page, width: number) {
  await page.goto('/p/tile-necklace-sample');
  await page.getByRole('button', { name: 'افزودن به سبد' }).first().click();
  await expect(page).toHaveURL(/\/cart$/);
  await page.goto('/checkout');
  const sum = page.locator('[data-items-total]');
  await expect(sum).toContainText('جمع کالاها');
  await expect(sum).toContainText('تومان');
  await noSideScroll(page, `checkout at ${width}`);

  await page.locator('[name="buyerName"]').fill('خریدار آزمون');
  await page.locator('[name="phone"]').fill('09121234567');
  await page.locator('[name="province"]').selectOption('تهران');
  await page.locator('[name="city"]').fill('تهران');
  await page.locator('[name="address"]').fill('خیابان آزمون، کوچهٔ نمونه، پلاک ۱');
  await page.locator('[name="postalCode"]').fill('1234567890');
  await page.getByRole('button', { name: 'دیدن روش‌ها و هزینهٔ ارسال' }).click();
  const post = page.locator('label').filter({ has: page.locator('input[name="shippingMethod"][value="post"]') });
  await post.click();
  await page.getByRole('button', { name: 'ثبت سفارش', exact: true }).click();
  await expect(page).toHaveURL(/\/orders\/\d+\?placed=1$/);
  await noSideScroll(page, `order at ${width}`);

  const copied = async (label: string) => {
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.getByRole('button', { name: `${label}: کپی شد` })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: `${label}: کپی شد` })).toHaveCount(1);
    return page.evaluate(() => navigator.clipboard.readText());
  };
  // what the page writes beside each button, in Latin digits with the separators taken out
  const shown = async (where: string) => latin(await page.locator(where).first().innerText()).replace(/[^0-9IR]/g, '');
  const card = await copied('کپی شمارهٔ کارت');
  expect(card).toMatch(/^\d{16}$/);
  expect(card).toBe(await shown('dd:has([data-copy]) span[dir="ltr"] >> nth=0'));
  const iban = await copied('کپی شمارهٔ شبا');
  expect(iban).toMatch(/^IR\d{24}$/);
  expect(iban).toBe(await shown('dd:has([data-copy]) span[dir="ltr"] >> nth=1'));
  const amount = await copied('کپی مبلغ به تومان');
  expect(amount).toMatch(/^[1-9]\d*$/);
  expect(amount).toBe(await shown('#pay ~ div p span.font-extrabold'));
  await noSideScroll(page, `order after copying at ${width}`);
}

test('the checkout sums the items first, and the order copies its numbers, on a 360-pixel phone', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await orderAndCopy(page, 360);
});

test('the same on a 1280-pixel desktop', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 }, locale: 'fa-IR' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await orderAndCopy(await context.newPage(), 1280);
  await context.close();
});
