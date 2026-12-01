import { expect, test, type Page } from '@playwright/test';

/**
 * v12 phase 12a (start plan V12_SITE_NEXT_START_PLAN.md §9.2): the filter panel of the product lists in a real browser,
 * with the site's own script. On a phone it opens from «فیلتر» as a window that the keyboard can reach, open, move inside
 * and close; a choice applies at once without losing the keyboard's place; a panel opened before the script woke stays
 * open with what was typed in it; beside the list (64rem and wider) it is never a window; and a price typed but not
 * applied goes when the address takes the filters off.
 */

const toggle = (page: Page) => page.locator('label[aria-controls="filters-sheet"]');
const box = (page: Page) => page.locator('#filters-open');
const sheet = (page: Page) => page.locator('#filters-sheet');
const stock = (page: Page) => page.locator('#filter-form input[name="stock"]');
const focused = (page: Page) => page.evaluate(() => {
  const el = document.activeElement;
  return el ? `${el.tagName.toLowerCase()}#${el.id}[${el.getAttribute('name') ?? ''}]` : '';
});
const hydrated = (page: Page) => page.waitForFunction(() => {
  const modules = (window as unknown as { __reactRouterRouteModules?: Record<string, unknown> }).__reactRouterRouteModules;
  return Boolean(modules && Object.keys(modules).length > 1);
});

test('the phone panel opens, moves and closes from the keyboard, and a choice keeps the keyboard\'s place', async ({ page }) => {
  await page.goto('/products');
  await hydrated(page);
  await toggle(page).focus();
  await page.keyboard.press('Enter');
  await expect(box(page)).toBeChecked();
  await expect(sheet(page)).toHaveAttribute('role', 'dialog');
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
  expect(await focused(page)).toBe('aside#filters-sheet[]');
  // Tab stays inside the open panel
  for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
  expect(await sheet(page).evaluate(el => el.contains(document.activeElement))).toBe(true);
  // a choice applies at once, the panel stays open and the keyboard stays on it
  await stock(page).focus();
  await page.keyboard.press('Space');
  await expect(page).toHaveURL(/\/products\?stock=1$/);
  await expect(stock(page)).toBeChecked();
  expect(await focused(page)).toBe('input#[stock]');
  await expect(box(page)).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(box(page)).not.toBeChecked();
  await expect(sheet(page)).not.toHaveAttribute('role', 'dialog');
  expect(await focused(page)).toBe('label#[]');
});

test('a panel opened before the script woke stays open, with the price typed in it', async ({ page }) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/assets/*.js', async (route) => { await held; await route.continue(); });
  await page.goto('/products', { waitUntil: 'domcontentloaded' });
  await page.locator('label[for="filters-open"]').first().click();
  await page.locator('#price-min').fill('500000');
  release();
  await hydrated(page);
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(box(page)).toBeChecked();
  await expect(page.locator('#price-min')).toHaveValue('500000');
  expect(await focused(page)).toBe('input#price-min[min]');
});

test('beside the list the panel is never a window: not when the page widens, nor when it comes back open', async ({ page }) => {
  await page.goto('/products');
  await hydrated(page);
  await toggle(page).click();
  await expect(sheet(page)).toHaveAttribute('role', 'dialog');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(box(page)).not.toBeChecked();
  await expect(sheet(page)).not.toHaveAttribute('role', 'dialog');
  // opened on the phone, left, and come back to at a computer's width
  await page.setViewportSize({ width: 360, height: 740 });
  await toggle(page).click();
  await expect(box(page)).toBeChecked();
  await page.goto('/robots.txt');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goBack();
  await hydrated(page);
  await expect(sheet(page)).not.toHaveAttribute('role', 'dialog');
  await expect(box(page)).not.toBeChecked();
});

test('a price typed but not applied goes when the address takes the filters off', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/products?min=800000&stock=1');
  await hydrated(page);
  await page.locator('#price-max').fill('900');
  // the price chip takes off the whole price
  await page.getByRole('link', { name: /برداشتن فیلتر از ۸۰۰٬۰۰۰ تومان/ }).click();
  await expect(page).toHaveURL(/\/products\?stock=1$/);
  await expect(page.locator('#price-max')).toHaveValue('');
  await page.locator('#price-max').fill('900');
  await page.getByRole('link', { name: 'پاک کردن همه' }).click();
  await expect(page).toHaveURL(/\/products$/);
  await expect(page.locator('#price-max')).toHaveValue('');
  await expect(stock(page)).not.toBeChecked();
  // the next choice applies only itself
  await stock(page).check();
  await expect(page).toHaveURL(/\/products\?stock=1$/);
});

test('a panel opened before the script woke on a page that then widened is no window', async ({ page }) => {
  // a tablet turned while the page loads: the box was ticked, but the panel is beside the list once the script wakes
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/assets/*.js', async (route) => { await held; await route.continue(); });
  await page.goto('/products', { waitUntil: 'domcontentloaded' });
  await page.locator('label[for="filters-open"]').first().click();
  await expect(box(page)).toBeChecked();
  await page.setViewportSize({ width: 1280, height: 800 });
  release();
  await hydrated(page);
  await expect(box(page)).not.toBeChecked();
  await expect(sheet(page)).not.toHaveAttribute('role', 'dialog');
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
});
