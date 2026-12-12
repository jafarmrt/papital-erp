import { deflateSync, crc32 } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { SITE_MOCK_URL } from './support';

/**
 * v12 phase 10 (launch pack part 8, start plan §7.4): a buyer's whole purchase on a phone, 360 pixels wide, with the
 * site's own JavaScript running: a product from the shop list, two of it into the cart, the address and the shipping
 * method, «ثبت سفارش», then the payment in two receipts (a card for part of it with a phone-sized photo, and the rest by
 * PAYA or SATNA). No page may scroll sideways, and no page may throw or break its security policy.
 */

/** A PNG of noise, over the 1.2 MB above which the receipt field redraws the photo as a smaller JPEG, and wider than
 * the 1600 pixels it keeps */
function bigPhoto(width = 2000, height = 400): Buffer {
  const row = width * 3 + 1;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) for (let x = 1; x < row; x++) raw[y * row + x] = Math.floor(Math.random() * 256);
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 2; // 8 bits, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The page is as wide as the phone: nothing scrolls sideways, and nothing shown sticks out of either edge (in a
 * right-to-left page what sticks out on the right cannot be scrolled to, so the width alone misses it) */
async function fitsThePhone(page: Page, where: string) {
  const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(size.client, `${where}: the page's width`).toBe(360);
  expect(size.scroll, `${where}: the page scrolls sideways`).toBeLessThanOrEqual(360);
  const outside = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    // inside a box that scrolls or clips (a row of cards, a drawer) a child may lie past the edge on purpose
    const clipped = (el: Element) => {
      for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
        if (getComputedStyle(up).overflowX !== 'visible') return true;
      }
      return false;
    };
    return [...document.body.querySelectorAll('*')].filter(el => {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || getComputedStyle(el).visibility === 'hidden') return false;
      return (box.left < -1 || box.right > width + 1) && !clipped(el);
    }).map(el => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} ${Math.round(el.getBoundingClientRect().left)}..${Math.round(el.getBoundingClientRect().right)}`);
  });
  expect(outside, `${where}: something sticks out of the phone's edge`).toEqual([]);
}

/** What the site last sent to the mock Storefront API */
async function lastWrite(): Promise<{ route: string; body: Record<string, unknown> }> {
  return (await (await fetch(`${SITE_MOCK_URL}/__mock/last`)).json() as { post: { route: string; body: Record<string, unknown> } }).post;
}

test('a buyer orders on a 360-pixel phone and pays in two receipts', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(`page error: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
  page.on('response', response => { if (response.status() >= 400) problems.push(`HTTP ${response.status()}: ${new URL(response.url()).pathname}`); });

  // the check itself sees a page that scrolls sideways, and a box that sticks out on the right where nothing scrolls
  await page.goto('/');
  await page.evaluate(() => { const wide = document.createElement('div'); wide.style.cssText = 'width:500px;height:1px'; document.body.append(wide); });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeGreaterThan(360);
  await page.goto('/');
  // only once the page's script has taken the page over: a box added inside <main> before that is a node React does not
  // know, so it draws the page again without it (React error 418) and the check finds nothing (v12 phase 12b: that race
  // was lost on a slower runner)
  await page.waitForFunction(() => {
    const modules = (window as unknown as { __reactRouterRouteModules?: Record<string, unknown> }).__reactRouterRouteModules;
    return Boolean(modules && Object.keys(modules).length > 1);
  });
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => { const out = document.createElement('div'); out.id = 'out-right'; out.style.cssText = 'height:4px;margin-right:-200px'; (document.querySelector('main') ?? document.body).append(out); });
  await expect(fitsThePhone(page, 'test of the check')).rejects.toThrow(/div#out-right/);

  // 1. the home page and the shop list, with the phone's bottom bar
  await page.goto('/');
  await expect(page.getByRole('navigation').filter({ hasText: 'سبد' }).last()).toBeVisible();
  await fitsThePhone(page, 'home');
  await page.goto('/products');
  await fitsThePhone(page, 'products');
  await page.locator('a[href="/p/tile-necklace-sample"]').first().click();
  await expect(page).toHaveURL(/\/p\/tile-necklace-sample$/);
  await expect(page.locator('#product-buy').getByRole('button', { name: 'افزودن به سبد' })).toBeVisible();
  await fitsThePhone(page, 'product');

  // 2. two into the cart
  await page.locator('#add-quantity').selectOption('2');
  await page.locator('#product-buy').getByRole('button', { name: 'افزودن به سبد' }).click();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByRole('button', { name: 'یکی بیشتر' })).toBeVisible();
  await fitsThePhone(page, 'cart');
  await page.getByRole('link', { name: 'ادامهٔ خرید و ثبت نشانی' }).click();

  // 3. the address, the shipping methods and «ثبت سفارش»
  await expect(page).toHaveURL(/\/checkout$/);
  await page.locator('[name="buyerName"]').fill('خریدار آزمون');
  await page.locator('[name="phone"]').fill('09121234567');
  await page.locator('[name="province"]').selectOption('تهران');
  await page.locator('[name="city"]').fill('تهران');
  await page.locator('[name="address"]').fill('خیابان آزمون، کوچهٔ نمونه، پلاک ۱');
  await page.locator('[name="postalCode"]').fill('1234567890');
  await fitsThePhone(page, 'checkout');
  await page.getByRole('button', { name: 'دیدن روش‌ها و هزینهٔ ارسال' }).click();
  const post = page.locator('label').filter({ has: page.locator('input[name="shippingMethod"][value="post"]') });
  await expect(post).toContainText('پست پیشتاز');
  await post.click();
  await expect(post.locator('input')).toBeChecked();
  await fitsThePhone(page, 'checkout with the methods');
  await page.getByRole('button', { name: 'ثبت سفارش', exact: true }).click();
  await expect(page).toHaveURL(/\/orders\/\d+\?placed=1$/);
  const placed = await lastWrite();
  expect(placed.body).toMatchObject({ shippingMethod: 'post', lines: [{ slug: 'tile-necklace-sample', quantity: 2 }] });

  // 4. the order's page: the shop's card and Sheba number, and the receipt form
  await expect(page.getByRole('heading', { name: 'فرستادن رسید' })).toBeVisible();
  await fitsThePhone(page, 'order');
  await page.locator('[name="reference"]').fill('PART0001');
  await page.locator('[name="cardLast4"]').fill('1234');
  await page.locator('[name="amount"]').fill('100000');
  await page.locator('[name="time"]').fill('09:00');
  const photo = bigPhoto();
  expect(photo.length).toBeGreaterThan(1_200_000);
  await page.locator('#field-image').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: photo });
  // the field redraws a big photo before it goes, so the phone sends less
  await expect.poll(() => page.locator('#field-image').evaluate(input => (input as HTMLInputElement).files?.[0]?.type)).toBe('image/jpeg');
  const shrunk = await page.locator('#field-image').evaluate(async input => {
    const bitmap = await createImageBitmap((input as HTMLInputElement).files![0]);
    return { width: bitmap.width, height: bitmap.height };
  });
  expect(shrunk).toEqual({ width: 1600, height: 320 });
  await page.getByRole('button', { name: 'فرستادن رسید' }).click();
  await expect(page.getByRole('heading', { name: 'فرستادن رسید واریز بعدی' })).toBeVisible();
  const first = await lastWrite();
  expect(first.route).toMatch(/^\/orders\/\d+\/receipts$/);
  expect(first.body).toMatchObject({ reference: 'PART0001', cardLast4: '1234', amount: '1000000' });
  expect(first.body).not.toHaveProperty('transferKind');
  expect(String(first.body.image)).toMatch(/^data:image\/jpeg;base64,/);
  expect(String(first.body.image).length).toBeLessThan(photo.length);
  await fitsThePhone(page, 'order with one receipt');

  // 5. the rest by PAYA or SATNA: the amount left is already in the form
  await page.getByText('پایا یا ساتنا', { exact: true }).click();
  await page.locator('[name="reference"]').fill('PAYA0002');
  // site design piece 8c: shown in Persian digits with «٬» between thousands; the site reads it back as Latin
  const shown = await page.locator('[name="amount"]').inputValue();
  expect(shown).toMatch(/^[۰-۹٬]+$/);
  const left = shown.replace(/٬/g, '').replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  expect(Number(left)).toBeGreaterThan(0);
  await page.locator('[name="time"]').fill('09:30');
  await page.getByRole('button', { name: 'فرستادن رسید' }).click();
  await expect(page.getByText('پس از تأیید فروشگاه').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: /فرستادن رسید/ })).toHaveCount(0);
  const second = await lastWrite();
  expect(second.body).toMatchObject({ reference: 'PAYA0002', transferKind: 'sheba', cardLast4: '' });
  // the toman left, sent in rial
  expect(second.body.amount).toBe(`${left}0`);
  await fitsThePhone(page, 'order paid');

  expect(problems).toEqual([]);
});
