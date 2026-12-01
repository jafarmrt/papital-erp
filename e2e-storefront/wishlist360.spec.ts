import { expect, test, type Page } from '@playwright/test';
import { SITE_MOCK_URL } from './support';

/**
 * v12 phase 12c (start plan V12_SITE_NEXT_START_PLAN.md §9.4): «علاقه‌مندی‌ها» and «اخیراً دیده‌اید» on a phone with the
 * site's own script (the mock has the shop's switch on). A guest's heart leads to the sign-in, and the product is in
 * «علاقه‌مندی‌های من» once the new account is made; a signed-in buyer's heart changes in place, stays pressed after a
 * reload and is taken off again; one taken off in «علاقه‌مندی‌های من» is not pressed on the next page, and the shop's
 * refusal is said on the card within the phone's width until the visitor does something else; a guest's heart is dropped
 * when the next sign-in goes elsewhere, and a shop that cannot answer is asked once a page; another buyer signing in
 * in the same tab sees their own hearts; the products seen last are below the next product, and «پاک کردن» forgets them.
 */
const hydrated = (page: Page) => page.waitForFunction(() => {
  const modules = (window as unknown as { __reactRouterRouteModules?: Record<string, unknown> }).__reactRouterRouteModules;
  return Boolean(modules && Object.keys(modules).length > 1);
});
const heart = (page: Page, slug: string) => page.locator(`form[data-wishlist="${slug}"] button`).first();
let phones = 0;
const phone = () => `0935${String(Date.now()).slice(-5)}${String(phones++).padStart(2, '0')}`;

/** a new account through the sign-up page (the mock sends no codes), coming back to `next` */
async function signUp(page: Page, next: string) {
  await page.goto(`/account/sign-up?next=${encodeURIComponent(next)}`);
  await hydrated(page);
  await page.getByLabel('شمارهٔ همراه').fill(phone());
  await page.getByLabel('نام و نام خانوادگی').fill('خریدار علاقه‌مندی');
  await page.getByLabel('رمز').fill('رمز-آزمون-1405');
  await page.getByRole('button', { name: 'ساختن حساب' }).click();
}

test('a guest\'s heart leads to the sign-in, and the product is kept once the account is made', async ({ page }) => {
  await page.goto('/products');
  await hydrated(page);
  await heart(page, 'tile-earrings-sample').click();
  await expect(page).toHaveURL(/\/account\/sign-in\?next=%2Faccount%2Fwishlist$/);
  await signUp(page, '/account/wishlist');
  await expect(page).toHaveURL(/\/account\/wishlist$/);
  await expect(page.locator('[data-wishlist-list] li')).toHaveCount(1);
  await expect(page.locator('[data-wishlist-list]')).toContainText('گوشواره');
  // the page's own heart shows it kept
  await expect(heart(page, 'tile-earrings-sample')).toHaveAttribute('aria-pressed', 'true');
});

test('a guest\'s heart is dropped when the next sign-in goes elsewhere (a shared browser)', async ({ page }) => {
  await page.goto('/products');
  await hydrated(page);
  await heart(page, 'gift-set-sample').click();
  await expect(page).toHaveURL(/\/account\/sign-in\?next=%2Faccount%2Fwishlist$/);
  // someone else makes an account, on their way to the products, not to the list
  await signUp(page, '/products');
  await expect(page).toHaveURL(/\/products$/);
  await page.goto('/account/wishlist');
  await expect(page.getByText('هنوز محصولی نگه نداشته‌اید.', { exact: false })).toBeVisible();
});

test('a shop that cannot say which products are kept is asked once a page, never again and again', async ({ page }) => {
  // to «حساب من», which has no heart (nothing asked, nothing kept by the site's server for this buyer yet)
  await signUp(page, '/account');
  await expect(page).toHaveURL(/\/account$/);
  const mock = async () => (await (await page.request.get(`${SITE_MOCK_URL}/__mock/wishlist`)).json()) as { savedFails: number };
  const failsBefore = (await mock()).savedFails;
  await page.request.get(`${SITE_MOCK_URL}/__mock/wishlist?failSaved=1`);
  let asks = 0;
  page.on('request', (req) => { if (req.url().includes('/account/wishlist/saved')) asks += 1; });
  try {
    const answered = page.waitForResponse(res => res.url().includes('/account/wishlist/saved'));
    await page.goto('/products');
    expect((await answered).status()).toBe(503);
    expect((await mock()).savedFails).toBe(failsBefore + 1);
    await hydrated(page);
    // a moment for any further ask to show (none is wanted)
    await page.waitForTimeout(1000);
    expect(asks).toBe(1);
    await expect(heart(page, 'gift-set-sample')).toHaveAttribute('aria-pressed', 'false');
  } finally {
    await page.request.get(`${SITE_MOCK_URL}/__mock/wishlist?failSaved=0`);
  }
});

test('a signed-in buyer\'s heart changes in place, stays after a reload, and comes off again', async ({ page }) => {
  await signUp(page, '/products');
  await expect(page).toHaveURL(/\/products$/);
  await hydrated(page);
  const necklace = heart(page, 'tile-necklace-sample');
  await expect(necklace).toHaveAttribute('aria-pressed', 'false');
  await Promise.all([page.waitForResponse(res => res.request().method() === 'POST' && res.url().includes('/account/wishlist')), necklace.click()]);
  await expect(necklace).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/\/products$/);
  await page.reload();
  await hydrated(page);
  await expect(heart(page, 'tile-necklace-sample')).toHaveAttribute('aria-pressed', 'true');
  // the product's page says the same, beside «اشتراک»
  await page.goto('/p/tile-necklace-sample');
  await hydrated(page);
  await expect(heart(page, 'tile-necklace-sample')).toHaveAttribute('aria-pressed', 'true');
  await expect(heart(page, 'tile-necklace-sample')).toHaveText('علاقه‌مندی');
  await heart(page, 'tile-necklace-sample').click();
  await expect(heart(page, 'tile-necklace-sample')).toHaveAttribute('aria-pressed', 'false');
  await page.goto('/account/wishlist');
  await expect(page.getByText('هنوز محصولی نگه نداشته‌اید.', { exact: false })).toBeVisible();
});

test('a product taken off in «علاقه‌مندی‌های من» is not pressed on the next page, and a refusal stays on the phone', async ({ page }) => {
  await signUp(page, '/products');
  await expect(page).toHaveURL(/\/products$/);
  await hydrated(page);
  await Promise.all([page.waitForResponse(res => res.request().method() === 'POST' && res.url().includes('/account/wishlist')), heart(page, 'tile-earrings-sample').click()]);
  await expect(heart(page, 'tile-earrings-sample')).toHaveAttribute('aria-pressed', 'true');
  // taken off on the list page with its plain «برداشتن», then back to the products by a link of the site
  await page.goto('/account/wishlist');
  await hydrated(page);
  await page.getByRole('button', { name: /^برداشتن/ }).first().click();
  await expect(page.getByText('هنوز محصولی نگه نداشته‌اید.', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: 'دیدن محصولات' }).click();
  await expect(page).toHaveURL(/\/products$/);
  await expect(heart(page, 'tile-earrings-sample')).toHaveAttribute('aria-pressed', 'false');
  // the shop refuses the next heart (a full list): its word is on the card, inside the phone's width, and goes
  await page.request.get(`${SITE_MOCK_URL}/__mock/wishlist?fail=409`);
  const last = heart(page, 'tile-necklace-sample');
  await last.click();
  const said = page.locator('[role="status"]', { hasText: 'حداکثر' });
  await expect(said).toBeVisible();
  await expect(last).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const box = await said.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 360).toBe(true);
  // it stays until the visitor does something else: a press elsewhere takes it away
  await page.waitForTimeout(1500);
  await expect(said).toBeVisible();
  await page.locator('h1').first().click();
  await expect(said).toBeHidden();
});

test('another buyer signing in in the same tab sees their own hearts, not the last buyer\'s', async ({ page }) => {
  await signUp(page, '/products');
  await expect(page).toHaveURL(/\/products$/);
  await hydrated(page);
  // the shop's answer is in before the page is left (a heart still on its way would be cut off by the navigation)
  await Promise.all([page.waitForResponse(res => res.request().method() === 'POST' && res.url().includes('/account/wishlist')), heart(page, 'gift-set-sample').click()]);
  await expect(heart(page, 'gift-set-sample')).toHaveAttribute('aria-pressed', 'true');
  // straight to a new account in the same tab, with no sign-out between, by the site's own links
  await page.evaluate(() => { window.history.pushState(null, '', '/account/sign-up?next=%2Fproducts'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.getByLabel('شمارهٔ همراه')).toBeVisible();
  await page.getByLabel('شمارهٔ همراه').fill(phone());
  await page.getByLabel('نام و نام خانوادگی').fill('خریدار دوم');
  await page.getByLabel('رمز').fill('رمز-آزمون-1405');
  await page.getByRole('button', { name: 'ساختن حساب' }).click();
  await expect(page).toHaveURL(/\/products$/);
  await expect(heart(page, 'gift-set-sample')).toHaveAttribute('aria-pressed', 'false');
});

test('the products seen last are below the next one, the newest first, until «پاک کردن»', async ({ page }) => {
  for (const slug of ['tile-earrings-sample', 'gift-set-sample', 'tile-necklace-sample']) {
    await page.goto(`/p/${slug}`);
    await hydrated(page);
    // the page has noted it (its script does once the page is up) before the next one is opened
    await page.waitForFunction(seen => (localStorage.getItem('sf_recent') ?? '').includes(`"${seen}"`), slug);
  }
  const row = page.locator('[data-recently-viewed]');
  await expect(row).toBeVisible();
  // this product is not in its own row
  const links = await row.locator('li a').evaluateAll(els => els.map(el => el.getAttribute('href')));
  expect(links).toEqual(['/p/gift-set-sample', '/p/tile-earrings-sample']);
  await row.getByRole('button', { name: 'پاک کردن' }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await hydrated(page);
  await expect(page.locator('[data-recently-viewed]')).toHaveCount(0);
});
