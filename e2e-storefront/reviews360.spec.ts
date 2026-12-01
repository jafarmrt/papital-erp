import { expect, test, type Page } from '@playwright/test';
import { SITE_MOCK_URL } from './support';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): «نظر خریداران» on a phone with the site's own script (the
 * mock has the shop's switch on). The accepted reviews of a product, their summary and the star on its card fit the
 * phone's width; a buyer whose order of it arrived is told first which name is shown, gives the stars with the keyboard,
 * writes a review that waits for the shop, finds it in «نظرهای من» and removes it again.
 */
const SLUG = 'tile-earrings-sample';
const hydrated = (page: Page) => page.waitForFunction(() => {
  const modules = (window as unknown as { __reactRouterRouteModules?: Record<string, unknown> }).__reactRouterRouteModules;
  return Boolean(modules && Object.keys(modules).length > 1);
});
const mock = (query: string) => fetch(`${SITE_MOCK_URL}/__mock/reviews?${query}`);
const narrow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
let phones = 0;
const phone = () => `0937${String(Date.now()).slice(-5)}${String(phones++).padStart(2, '0')}`;

/** a new account through the sign-up page (the mock sends no codes), coming back to `next` */
async function signUp(page: Page, next: string) {
  await page.goto(`/account/sign-up?next=${encodeURIComponent(next)}`);
  await hydrated(page);
  await page.getByLabel('شمارهٔ همراه').fill(phone());
  await page.getByLabel('نام و نام خانوادگی').fill('نگار خریدار نمونه');
  await page.getByLabel('رمز').fill('رمز-آزمون-1405');
  await page.getByRole('button', { name: 'ساختن حساب' }).click();
}

test.beforeAll(async () => {
  await mock('reset=1');
  await mock(`seed=${SLUG}&stars=5&name=${encodeURIComponent('رضا')}&text=${encodeURIComponent('رنگ کاشی‌اش از عکس هم زیباتر است و بسته‌بندی خیلی خوب بود.')}&reply=${encodeURIComponent('سپاس از شما')}`);
  await mock(`seed=${SLUG}&stars=4&name=${encodeURIComponent('مینا')}`);
});

test('the accepted reviews, their summary and the card\'s star fit the phone', async ({ page }) => {
  // the site keeps a product's reviews a little while: read again until the seeded ones are there
  await expect(async () => {
    await page.goto(`/p/${SLUG}`);
    await expect(page.locator('[data-review-summary]')).toContainText('۴٫۵', { timeout: 1000 });
  }).toPass({ timeout: 45_000 });
  const section = page.locator('#reviews');
  await expect(section.getByRole('heading', { name: 'نظر خریداران' })).toBeVisible();
  await expect(section.locator('[data-review-summary]')).toContainText('از ۲ نظر خریدار');
  await expect(section.locator('[data-review-list] li')).toHaveCount(2);
  await expect(section.locator('[data-review-list]')).toContainText('رضا');
  await expect(section.locator('[data-review-list]')).toContainText('پاسخ پاپیتال');
  await expect(section).toContainText('خریدارانی که سفارششان رسیده');
  await section.scrollIntoViewIfNeeded();
  await narrow(page);
  await expect(async () => {
    await page.goto('/products');
    await expect(page.locator('[data-card-rating]').first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 45_000 });
  await narrow(page);
});

test('a buyer whose order arrived writes a review with the keyboard\'s stars, sees it waiting, and removes it', async ({ page }) => {
  await mock(`eligible=${SLUG}`);
  await signUp(page, `/p/${SLUG}`);
  await expect(page).toHaveURL(new RegExp(`/p/${SLUG}$`));
  await hydrated(page);
  const form = page.locator('[data-review-form]');
  await expect(form.locator('[data-review-name]')).toContainText('نام کوچک شما («نگار»)');
  await form.getByRole('radio', { name: '۴ ستاره از ۵' }).focus();
  await page.keyboard.press('Space');
  await expect(form.getByRole('radio', { name: '۴ ستاره از ۵' })).toBeChecked();
  await form.getByRole('textbox').fill('اندازه‌اش درست بود.');
  await narrow(page);
  await form.getByRole('button', { name: 'فرستادن نظر' }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${SLUG}\\?review=saved#review$`));
  await expect(page.locator('[data-review-note]')).toContainText('نظر شما ثبت شد');
  const mine = page.locator('[data-my-review]');
  await expect(mine.locator('[data-review-state]')).toHaveText('در انتظار تأیید فروشگاه');
  await expect(mine).toContainText('اندازه‌اش درست بود.');
  await narrow(page);

  // «حساب من» leads to «نظرهای من», where it is removed
  await page.goto('/account');
  await page.locator('[data-reviews-link]').click();
  await expect(page).toHaveURL(/\/account\/reviews$/);
  await expect(page.locator(`[data-my-review="${SLUG}"]`)).toContainText('در انتظار تأیید فروشگاه');
  await narrow(page);
  await page.locator(`[data-my-review="${SLUG}"]`).getByRole('button', { name: /^پاک کردن نظر/ }).click();
  await expect(page).toHaveURL(/\/account\/reviews\?review=removed$/);
  await expect(page.getByRole('status')).toHaveText('نظر شما پاک شد.');
  await expect(page.locator(`[data-my-review="${SLUG}"]`)).toHaveCount(0);
  await page.goto(`/p/${SLUG}`);
  await expect(page.locator('[data-review-form]')).toBeVisible();
});
