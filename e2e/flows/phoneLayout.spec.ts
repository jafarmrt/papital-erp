import { expect, test } from '@playwright/test';
import { signIn } from '../support/flowKit';

/**
 * v12: a price list name is the owner's own text and may be one long word; on a phone it ran out of its card on the pricing
 * page. The names are put in the server's answer, so the price lists of the database stay as they are.
 */
const LISTS = ['قیمت خرده‌فروشی فروشگاه', 'قیمت همکاری_عمده‌فروشی_نمایندگی‌ها', 'قیمت صادراتی یورویی'];

test('the price list names stay inside their card on a phone', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.route(url => url.pathname.endsWith('/items/pricing-page'), async route => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...await answer.json(), strategies: LISTS } });
  });
  await page.goto('/pricing');
  const label = page.getByText('سیاست‌های قیمتی فعال:');
  const names = label.locator('xpath=following-sibling::strong');
  await expect(names).toContainText('همکاری_عمده‌فروشی_نمایندگی‌ها');
  const [card, text] = await names.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return [element.parentElement!.getBoundingClientRect(), range.getBoundingClientRect()].map(box => ({ left: box.left, right: box.right }));
  });
  expect(text.left).toBeGreaterThanOrEqual(card.left);
  expect(text.right).toBeLessThanOrEqual(card.right);
});
