import { expect, test, type Page } from '@playwright/test';
import { SITE_MOCK_URL } from './support';

/**
 * v12 phase 12d (start plan V12_SITE_NEXT_START_PLAN.md §9.5): «موجود شد خبرم کن» on a phone with the site's own script
 * (the mock has the shop's switch on). A guest's button leads to the sign-in, and the request is in «منتظر موجود شدن»
 * once the new account is made; a signed-in buyer's button, in the place of «فعلاً ناموجود», changes in place, stays
 * after a reload and is cancelled again, all within the phone's width, the keyboard's focus following it; a buyer no
 * message can reach sees «فعلاً ناموجود» and no button.
 */
const OUT = 'gift-set-sample';
const hydrated = (page: Page) => page.waitForFunction(() => {
  const modules = (window as unknown as { __reactRouterRouteModules?: Record<string, unknown> }).__reactRouterRouteModules;
  return Boolean(modules && Object.keys(modules).length > 1);
});
const alertForm = (page: Page) => page.locator(`form[data-stock-alert="${OUT}"]`);
let phones = 0;
const phone = () => `0936${String(Date.now()).slice(-5)}${String(phones++).padStart(2, '0')}`;

/** a new account through the sign-up page (the mock sends no codes), coming back to `next` */
async function signUp(page: Page, next: string) {
  await page.goto(`/account/sign-up?next=${encodeURIComponent(next)}`);
  await hydrated(page);
  await page.getByLabel('شمارهٔ همراه').fill(phone());
  await page.getByLabel('نام و نام خانوادگی').fill('خریدار خبر موجودی');
  await page.getByLabel('رمز').fill('رمز-آزمون-1405');
  await page.getByRole('button', { name: 'ساختن حساب' }).click();
}

test('a guest\'s button leads to the sign-in, and the request is waiting once the account is made', async ({ page }) => {
  await page.goto(`/p/${OUT}`);
  await hydrated(page);
  // in the place of «فعلاً ناموجود»
  await expect(page.getByRole('button', { name: 'فعلاً ناموجود' })).toHaveCount(0);
  await alertForm(page).getByRole('button', { name: 'موجود شد خبرم کن' }).click();
  await expect(page).toHaveURL(/\/account\/sign-in\?next=%2Faccount%2Fstock-alerts$/);
  await signUp(page, '/account/stock-alerts');
  await expect(page).toHaveURL(/\/account\/stock-alerts$/);
  await expect(page.locator('[data-alert-list] li')).toHaveCount(1);
  await expect(page.locator(`[data-alert="${OUT}"]`)).toContainText('منتظر');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('a signed-in buyer asks in place, the request stays after a reload, and is cancelled again', async ({ page }) => {
  await signUp(page, `/p/${OUT}`);
  await expect(page).toHaveURL(new RegExp(`/p/${OUT}$`));
  await hydrated(page);
  await Promise.all([
    page.waitForResponse(res => res.url().includes('/account/stock-alerts') && res.request().method() === 'POST'),
    alertForm(page).getByRole('button', { name: 'موجود شد خبرم کن' }).click(),
  ]);
  await expect(alertForm(page)).toContainText('وقتی موجود شد خبرتان می‌کنیم.');
  await expect(page).toHaveURL(new RegExp(`/p/${OUT}$`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.reload();
  await hydrated(page);
  await expect(alertForm(page)).toContainText('وقتی موجود شد خبرتان می‌کنیم.');
  await Promise.all([
    page.waitForResponse(res => res.url().includes('/account/stock-alerts') && res.request().method() === 'POST'),
    alertForm(page).getByRole('button', { name: /^لغو خبر موجود شدن/ }).click(),
  ]);
  await expect(alertForm(page).getByRole('button', { name: 'موجود شد خبرم کن' })).toBeVisible();
  // «حساب من» leads to the list, which has nothing waiting now
  await page.goto('/account');
  await page.locator('[data-alerts-link]').click();
  await expect(page).toHaveURL(/\/account\/stock-alerts$/);
  await expect(page.locator(`[data-alert="${OUT}"]`)).toHaveCount(0);
});

test('the keyboard asks and cancels, and the focus follows the button drawn in its place', async ({ page }) => {
  await signUp(page, `/p/${OUT}`);
  await expect(page).toHaveURL(new RegExp(`/p/${OUT}$`));
  await hydrated(page);
  await alertForm(page).getByRole('button', { name: 'موجود شد خبرم کن' }).focus();
  await Promise.all([
    page.waitForResponse(res => res.url().includes('/account/stock-alerts') && res.request().method() === 'POST'),
    page.keyboard.press('Enter'),
  ]);
  await expect(alertForm(page).getByRole('button', { name: /^لغو خبر موجود شدن/ })).toBeFocused();
  await Promise.all([
    page.waitForResponse(res => res.url().includes('/account/stock-alerts') && res.request().method() === 'POST'),
    page.keyboard.press('Enter'),
  ]);
  await expect(alertForm(page).getByRole('button', { name: 'موجود شد خبرم کن' })).toBeFocused();
});

test('a buyer no message can reach sees no button', async ({ page }) => {
  await signUp(page, '/account');
  await expect(page).toHaveURL(/\/account$/);
  await page.request.get(`${SITE_MOCK_URL}/__mock/stock-alerts?channel=none`);
  try {
    await page.goto(`/p/${OUT}`);
    await hydrated(page);
    await expect(page.getByRole('button', { name: 'فعلاً ناموجود' })).toBeVisible();
    await expect(alertForm(page)).toHaveCount(0);
  } finally {
    await page.request.get(`${SITE_MOCK_URL}/__mock/stock-alerts?channel=sms`);
  }
});

/** asks in place on the product page, then reads the page again: the loader says the request is waiting */
async function askedAndReloaded(page: Page) {
  await signUp(page, `/p/${OUT}`);
  await expect(page).toHaveURL(new RegExp(`/p/${OUT}$`));
  await hydrated(page);
  await Promise.all([
    page.waitForResponse(res => res.url().includes('/account/stock-alerts') && res.request().method() === 'POST'),
    alertForm(page).getByRole('button', { name: 'موجود شد خبرم کن' }).click(),
  ]);
  await expect(alertForm(page)).toContainText('وقتی موجود شد خبرتان می‌کنیم.');
  await page.reload();
  await hydrated(page);
}

test('review: a refused ask after an accepted cancel keeps the cancelled state, not the page\'s first', async ({ page }) => {
  await askedAndReloaded(page);
  await Promise.all([
    page.waitForResponse(res => res.url().includes('/account/stock-alerts') && res.request().method() === 'POST'),
    alertForm(page).getByRole('button', { name: /^لغو خبر موجود شدن/ }).click(),
  ]);
  await expect(alertForm(page).getByRole('button', { name: 'موجود شد خبرم کن' })).toBeVisible();
  await page.request.get(`${SITE_MOCK_URL}/__mock/stock-alerts?fail=503`);
  await Promise.all([
    page.waitForResponse(res => res.url().includes('/account/stock-alerts') && res.request().method() === 'POST'),
    alertForm(page).getByRole('button', { name: 'موجود شد خبرم کن' }).click(),
  ]);
  await expect(alertForm(page).getByRole('alert')).not.toBeEmpty();
  await expect(alertForm(page).getByRole('button', { name: 'موجود شد خبرم کن' })).toBeVisible();
  await expect(alertForm(page)).not.toContainText('وقتی موجود شد خبرتان می‌کنیم.');
});

test('review: a waiting buyer no message can reach any more cancels in place and sees «فعلاً ناموجود», with the focus', async ({ page }) => {
  await askedAndReloaded(page);
  await page.request.get(`${SITE_MOCK_URL}/__mock/stock-alerts?channel=none`);
  try {
    await page.reload();
    await hydrated(page);
    await alertForm(page).getByRole('button', { name: /^لغو خبر موجود شدن/ }).focus();
    await Promise.all([
      page.waitForResponse(res => res.url().includes('/account/stock-alerts') && res.request().method() === 'POST'),
      page.keyboard.press('Enter'),
    ]);
    const out = page.locator(`[data-stock-alert-out="${OUT}"]`);
    await expect(out).toHaveText('فعلاً ناموجود');
    await expect(out).toBeFocused();
  } finally {
    await page.request.get(`${SITE_MOCK_URL}/__mock/stock-alerts?channel=sms`);
  }
});
