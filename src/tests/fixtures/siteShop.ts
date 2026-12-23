import request from 'supertest';
import { and, eq, inArray, like } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import {
  accounts, appSettings, bankAccounts, itemPrices, items, storefrontOrderRefunds, storefrontOrders, storefrontPaymentReceipts, storefrontProducts, storefrontShippingMethods,
} from '../../db/schema.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { money } from '../../lib/money.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { getAdminSession, getTestApp } from './httpTestHelper.js';

type Body = Record<string, unknown>;

/**
 * A shop site switched on for one test, on real Express routes: its retail price list, a bank account that receives the
 * payments, the site settings (saved through their own route), an API key and a flat shipping method. `publish` puts an
 * item on the site at a price; `close` removes what the test made and puts the settings back.
 */
export const SITE_CARD = '6037991234567893';
export const SITE_IBAN = 'IR050170000000123456789012';
export const SITE_SHIPPING = '500000';

export async function openSiteShop(tag: string, options: { warehouseCode: string }) {
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  const app = await getTestApp();
  const admin = await getAdminSession();
  const erp = {
    get: (url: string) => request(app).get(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken),
    put: (url: string, body: Body) => request(app).put(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
    post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
  };
  const itemIds: number[] = [];
  let bankId: number | null = null;
  let methodId: number | null = null;

  const close = async () => {
    if (itemIds.length > 0) {
      const orders = await orm.select({ id: storefrontOrders.id }).from(storefrontOrders).where(like(storefrontOrders.requestKey, `rk-${tag}-%`));
      const orderIds = orders.map(o => o.id);
      if (orderIds.length > 0) {
        await orm.delete(storefrontOrderRefunds).where(inArray(storefrontOrderRefunds.orderId, orderIds)).catch(() => undefined);
        await orm.delete(storefrontPaymentReceipts).where(inArray(storefrontPaymentReceipts.orderId, orderIds)).catch(() => undefined);
        await orm.delete(storefrontOrders).where(inArray(storefrontOrders.id, orderIds)).catch(() => undefined);
      }
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
    if (methodId !== null) await orm.update(storefrontShippingMethods).set({ isDeleted: 1 }).where(eq(storefrontShippingMethods.id, methodId)).catch(() => undefined);
    if (bankId !== null) await orm.update(bankAccounts).set({ isActive: 0, isDeleted: 1 }).where(eq(bankAccounts.id, bankId)).catch(() => undefined);
    await orm.delete(appSettings).where(like(appSettings.key, 'sf\\_%'));
    if (savedSettings.length > 0) await orm.insert(appSettings).values(savedSettings);
    if (savedStrategies.length > 0) await orm.update(appSettings).set({ value: savedStrategies[0].value }).where(eq(appSettings.key, 'pricing_strategies'));
    else await orm.delete(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
    invalidateSettingsCache();
  };

  try {
    const retailList = `تکی سایت آزمون ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = JSON.stringify([...('titles' in current ? current.titles : []), retailList]);
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: strategies })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: strategies } });
    invalidateSettingsCache();
    const [ledger] = await orm.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.code, '1001'), eq(accounts.isDeleted, 0)));
    const [bank] = await orm.insert(bankAccounts).values({
      code: `ERP-TEST-SITE-${tag}`, title: 'ERP-TEST-MARKER حساب دریافت سایت', type: 'bank', currency: 'IRR',
      accountId: ledger?.id ?? null, initialBalance: money(0), currentBalance: money(0),
    }).returning({ id: bankAccounts.id });
    bankId = bank.id;
    const base = {
      cardNumber: SITE_CARD, cardHolder: 'گالری پاپیتال', bankName: 'ملت', iban: SITE_IBAN, freeShippingThreshold: '',
      reservationHours: 24, retailPriceList: retailList, wholesalePriceList: '', lowStockThreshold: 0, stockDisplay: 'count',
      warehouseCode: options.warehouseCode, whatsappNumber: '', whatsappEnabled: false, enabled: true, ordersEnabled: true, treasuryAccountId: bank.id,
      openOrdersPerPhone: 3,
    };
    const save = async (patch: Body = {}) => {
      const read = await erp.get('/api/storefront/settings');
      const res = await erp.put('/api/storefront/settings', { ...base, ...patch, version: Number(read.body.data?.version) });
      if (res.status !== 200) throw new Error(`setup: save the site settings: ${res.status} ${JSON.stringify(res.body)}`);
    };
    await save();
    const made = await erp.post('/api/storefront/api-key');
    if (made.status !== 201) throw new Error(`setup: the site key: ${made.status}`);
    const apiKey = String(made.body.data?.apiKey ?? '');
    let writes = 0;
    const site = {
      get: (url: string, orderKey = '') => request(app).get(url).set('Authorization', `Bearer ${apiKey}`).set('X-Order-Key', orderKey),
      // each write names a buyer address of its own, so one test never spends the shared write limit
      post: (url: string, body: Body, orderKey = '') => request(app).post(url).set('Authorization', `Bearer ${apiKey}`).set('X-Order-Key', orderKey)
        .set('X-Storefront-Client-IP', `10.84.${Number(tag.slice(-2))}.${(writes++ % 250) + 1}`).send(body),
    };
    const shippingMethod = `site-${tag}`;
    const method = await erp.post('/api/storefront/shipping-methods', {
      code: shippingMethod, title: 'پست آزمون سایت', description: '', pricing: 'flat', flatRate: SITE_SHIPPING, isActive: true,
      isFreeShippingEligible: false, sortOrder: 1, rates: [],
    });
    if (method.status !== 201) throw new Error(`setup: the shipping method: ${method.status} ${JSON.stringify(method.body)}`);
    methodId = Number(method.body.data.id);

    /** puts an item on the site at a retail price (whole rial) */
    const publish = async (itemId: number, slug: string, price: string) => {
      itemIds.push(itemId);
      await orm.insert(itemPrices).values({ itemId, title: retailList, price: money(price), currency: 'IRR' });
      const res = await erp.put(`/api/storefront/products/${itemId}`, { published: true, slug, seoTitle: '', seoDescription: '', sortOrder: 0, version: 0 });
      if (res.status !== 200) throw new Error(`setup: publish ${slug}: ${res.status} ${JSON.stringify(res.body)}`);
    };
    /** a guest's order of one item; `phone` is a full mobile number (09…) of its own, since open orders are counted by phone */
    const order = (phone: string, slug: string, key: string, quantity = 1) => site.post('/api/storefront/v1/orders', {
      requestKey: `rk-${tag}-${key}-checkout`, recipientName: `خریدار آزمون ${tag}`, phone, province: 'تهران', city: 'تهران',
      address: 'خیابان آزمون، پلاک ۱', postalCode: '1234567890', note: '', shippingMethod, lines: [{ slug, quantity }],
    });
    const unitsOf = async (slug: string): Promise<number | undefined> => (await site.get(`/api/storefront/v1/products/${slug}`)).body.data?.stock?.quantity;
    return { erp, site, save, publish, order, unitsOf, bankId: bank.id, close };
  } catch (err) {
    await close();
    throw err;
  }
}

export type SiteShop = Awaited<ReturnType<typeof openSiteShop>>;
