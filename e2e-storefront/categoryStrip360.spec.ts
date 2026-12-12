import { expect, test } from '@playwright/test';

/**
 * Site review fix 3d (ر۵): on a 360-pixel phone the category strip of «همهٔ محصولات» has a line of its own, under
 * neither «فیلتر» nor the order, as wide as the bar, and its far end fades so it reads as one that slides.
 */
test('the category strip has its own line on a phone, beside neither button', async ({ page }) => {
  await page.goto('/products');
  const strip = page.locator('[data-category-strip]');
  await expect(strip).toBeVisible();
  const boxes = await page.evaluate(() => {
    const box = (el: Element | null) => el?.getBoundingClientRect() ?? null;
    const strip = box(document.querySelector('[data-category-strip]'));
    const filter = box(document.querySelector('label[for="filters-open"]'));
    const sort = box(document.querySelector('#sort'));
    const bar = box(document.querySelector('[data-category-strip]')?.parentElement ?? null);
    return { strip, filter, sort, bar, mask: getComputedStyle(document.querySelector('[data-category-strip]')!).maskImage };
  });
  // the strip is above both buttons, not beside them
  expect(boxes.strip!.bottom).toBeLessThanOrEqual(boxes.filter!.top + 1);
  expect(boxes.strip!.bottom).toBeLessThanOrEqual(boxes.sort!.top + 1);
  // and nearly as wide as the bar (less its padding)
  expect(boxes.strip!.width).toBeGreaterThan(boxes.bar!.width - 40);
  // the fade is at the far end (the left of a right-to-left page), never over «همه» at the start
  expect(boxes.mask).toMatch(/linear-gradient\(90deg, rgba\(0, 0, 0, 0\)/);
  // and the strip runs on past its last chip as far as the fade (2.5rem), so the last chip scrolls clear of it
  expect(await strip.evaluate(el => parseFloat(getComputedStyle(el).paddingLeft))).toBeGreaterThanOrEqual(40);
  // it still slides when its chips are wider than the phone
  const slides = await strip.evaluate(el => el.scrollWidth > el.clientWidth);
  const chips = await strip.locator('li').count();
  if (chips > 4) expect(slides).toBe(true);
  const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(size.scroll).toBeLessThanOrEqual(size.client);
});
