import { expect, test, type Page } from '@playwright/test';

/**
 * Site review fix 3a (docs/roadmap/V12_SITE_REVIEW_FIX_START_PLAN.md §3.4): on a 360-pixel phone, once the buy box of a
 * product is out of sight a bar along the bottom shows the price and «افزودن به سبد», above the bottom bar; it hides
 * again when the box is back in sight, and its button sends the page's own form with the count chosen there. A
 * product out of stock has no bar, and the footer is never left under it.
 */
const hydrated = (page: Page) => page.waitForFunction(() => {
  const modules = (window as unknown as { __reactRouterRouteModules?: Record<string, unknown> }).__reactRouterRouteModules;
  return Boolean(modules && Object.keys(modules).length > 1);
});
const bar = (page: Page) => page.locator('[data-buy-bar-shown]');

test('the buy bar shows once the buy box is out of sight, sits above the bottom bar and adds the chosen count', async ({ page }) => {
  await page.goto('/p/tile-necklace-sample');
  await hydrated(page);
  // the first screen of a phone: the buy box may or may not be in sight; at the box itself the bar is hidden
  await page.locator('#product-buy').scrollIntoViewIfNeeded();
  await expect(bar(page)).toHaveCount(0);
  await page.locator('#add-quantity').selectOption('2');
  // further down the page the box is out of sight, and the bar comes
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).toContainText('افزودن به سبد');
  await expect(bar(page)).toContainText('تومان');
  const navBox = await page.locator('[data-bottom-nav]').boundingBox();
  // once its slide in has ended, the bar's foot meets the bottom bar's top
  await expect.poll(async () => {
    const box = await bar(page).boundingBox();
    return box && navBox ? Math.round(box.y + box.height - navBox.y) : null;
  }).toBe(0);
  const barBox = await bar(page).boundingBox();
  // the footer's last line is above the bar, not under it
  const footer = await page.locator('footer').last().boundingBox();
  expect(footer && barBox && footer.y + footer.height <= barBox.y + 1).toBe(true);
  // no sideways scroll
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // the floating WhatsApp button, when there is one, stands above the bar
  // the floating WhatsApp button stands above the bar (the sample shop has none, so a stand-in with its mark is placed as
  // the site places it: fixed, at the end, its foot set by the stylesheet)
  await page.evaluate(() => {
    const stand = document.createElement('a');
    stand.dataset.floatingWhatsapp = '';
    stand.style.cssText = 'position:fixed;inset-inline-end:16px;width:56px;height:56px;bottom:20px';
    stand.style.removeProperty('bottom');
    document.body.append(stand);
  });
  const whatsapp = await page.locator('[data-floating-whatsapp]').boundingBox();
  expect(whatsapp!.y + whatsapp!.height).toBeLessThanOrEqual(barBox!.y);
  // back at the box the bar goes again, out of reach of a screen reader and the keyboard
  await page.locator('#product-buy').scrollIntoViewIfNeeded();
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator('[inert][aria-hidden="true"]').filter({ hasText: 'افزودن به سبد' })).toHaveCount(1);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(bar(page)).toBeVisible();
  await bar(page).getByRole('button', { name: 'افزودن به سبد' }).click();
  await expect(page).toHaveURL(/\/cart$/);
  // the count picked in the box went with the bar's button
  await expect(page.locator('[aria-label="تعداد ۲"]')).toBeVisible();
});

test('a product out of stock has no buy bar', async ({ page }) => {
  await page.goto('/p/gift-set-sample');
  await hydrated(page);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);
  await expect(page.locator('[data-buy-bar-shown]')).toHaveCount(0);
  expect(await page.evaluate(() => document.body.dataset.buyBar)).toBeUndefined();
});
