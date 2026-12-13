import { expect, test } from '@playwright/test';

/**
 * Site review fix 4a: in the cart, a line's photo box is as tall as its 4:5 photo, not as tall as the words beside it.
 */
test('the cart photo box is the photo\'s own height', async ({ page }) => {
  await page.goto('/p/tile-necklace-sample');
  await page.getByRole('button', { name: 'افزودن به سبد' }).first().click();
  await expect(page).toHaveURL(/\/cart$/);
  const box = page.locator('[data-cart-photo]').first();
  await expect(box).toBeVisible();
  const sizes = await box.evaluate(el => {
    const outer = el.getBoundingClientRect();
    const inner = (el.querySelector('img, div') as HTMLElement).getBoundingClientRect();
    const row = el.parentElement!.getBoundingClientRect();
    return { outer: outer.height, inside: el.clientHeight, inner: inner.height, row: row.height };
  });
  // inside its hairline border, the box holds the photo and nothing more
  expect(Math.abs(sizes.inside - sizes.inner)).toBeLessThanOrEqual(1);
  expect(sizes.row).toBeGreaterThan(sizes.outer);
});
