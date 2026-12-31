import { expect, test } from '@playwright/test';
import { adminApi, businessToday, closeDb, createSupplier, dataOf, db, signIn, uniqueSuffix, type Json } from '../support/flowKit';

/**
 * v12 (request 10): the goods of an event come back on one transfer from the window, and its print holds every row with the
 * sale price, over as many pages as it needs (before, only the first page of a document printed from a window came out).
 */
const TEXT = {
  tab: 'حواله‌های انتقال', returnAll: 'برگشت همهٔ مانده', source: /انبار مبدا/, submit: /تایید و صدور/, print: 'چاپ حواله', list: 'قیمت فروش از فهرست',
} as const;
const GOODS = 40;

test.afterAll(closeDb);

test('the goods left at an event come back on one transfer, printed whole', async ({ page }) => {
  const api = await adminApi();
  const tag = uniqueSuffix().toLowerCase();
  const day = businessToday().iso;
  const supplier = await createSupplier(api, `supplier ${tag}`);
  const event = `ev${tag}`;
  await api.send('post', '/api/warehouses', { name: `event ${tag}`, code: event });
  const [{ code: main }] = await db<{ code: string }>('SELECT code FROM warehouses WHERE is_active = 1 ORDER BY id LIMIT 1');
  const ids: number[] = [];
  for (let i = 0; i < GOODS; i++) {
    ids.push(Number(dataOf<Json>(await api.send('post', '/api/items', { type: 'product', name: `goods ${tag} ${i}`, code: `G${tag}${i}`, unit: 'عدد', category: 'دستبند' })).id));
  }
  await api.send('post', '/api/documents', {
    docType: 'receipt', status: 'final', refNumber: 'auto', date: day, partyId: supplier.id, buyer_name: supplier.name,
    items: ids.map(itemId => ({ itemId, quantity: 5, unit_price: 1000, location: main })),
  });
  await api.send('post', '/api/inventory/transfer', { fromLocation: main, toLocation: event, date: day, lines: ids.map(itemId => ({ itemId, quantity: 2 })) });

  await signIn(page);
  await page.goto('/audit');
  await page.getByRole('button', { name: TEXT.tab }).click();
  await page.getByRole('button', { name: TEXT.returnAll }).click();
  await page.getByLabel(TEXT.source).selectOption(event);
  await expect(page.locator('li[data-item]')).toHaveCount(GOODS);
  await page.getByRole('button', { name: TEXT.submit }).click();

  // the recorded transfer opens by itself, with its print
  await page.getByRole('button', { name: TEXT.print }).click();
  await expect(page.getByLabel(TEXT.list)).toBeEnabled();
  const pdf = (await page.pdf({ format: 'A4', preferCSSPageSize: true })).toString('latin1');
  expect(pdf.match(/\/Type\s*\/Page\b/g)?.length).toBe(2);

  const [left] = await db<{ event: number; main: number }>(
    `SELECT sum(s.current_stock) FILTER (WHERE w.code = $2)::float8 AS event, sum(s.current_stock) FILTER (WHERE w.code = $3)::float8 AS main
       FROM item_warehouse_stocks s JOIN warehouses w ON w.id = s.warehouse_id WHERE s.item_id = ANY($1)`, [ids, event, main]);
  expect(left).toEqual({ event: 0, main: GOODS * 5 });
  await api.dispose();
});
