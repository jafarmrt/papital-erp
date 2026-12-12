import { expect, test, type Page } from '@playwright/test';

/**
 * Site review fix 3c (ر۳، ر۴): «ثبت سفارش» shows the items' sum before the methods are quoted, and the order's page has
 * «کپی» beside the card, the Sheba number and the amount, which puts Latin digits with no separator on the clipboard.
 * On a 360-pixel phone and on a 1280-pixel desktop, with nothing scrolling sideways.
 */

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
    return page.evaluate(() => navigator.clipboard.readText());
  };
  expect(await copied('کپی شمارهٔ کارت')).toMatch(/^\d{16}$/);
  expect(await copied('کپی شمارهٔ شبا')).toMatch(/^IR\d{24}$/);
  expect(await copied('کپی مبلغ')).toMatch(/^[1-9]\d*$/);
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
