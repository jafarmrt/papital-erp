import request from 'supertest';
import { and, asc, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import {
  accounts, appSettings, bankAccounts, documentItems, itemPrices, items, storefrontDiscountCodes, storefrontDiscountRedemptions, storefrontOrders,
  storefrontPaymentReceipts, storefrontProducts, storefrontSales, storefrontShippingMethods, warehouses,
} from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { money } from '../../lib/money.js';
import { fin } from '../../lib/financialDecimal.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { forgetOnSale } from '../../services/storefront/storefrontOnSaleCache.js';
import { priceCart } from '../../services/storefront/storefrontOrderCart.js';
import { storefrontSettingValues } from '../../services/storefront/storefrontSettings.service.js';

/**
 * v12 phase 11b (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.3 and §8.4; migration 0047), on real Express routes and
 * PostgreSQL: a live sale on the site and in its orders. Before this piece a sale changed no price. Now the Storefront
 * API sends a sale item's sale price as `retailPrice`, its base price struck through with the sale's «٪» and the sale's
 * last day, and nothing else of the sale; a sale that is off, yet to start or over changes nothing. The quote and the
 * order price the sale line at the sale's price, a discount code applies to the lines without a sale only (and a cart
 * all on sale takes none), the proforma keeps the base price as the unit price with the sale as the line's discount, and
 * the order keeps the sale total apart (payable = items after the sales − code + shipping). A group's buyer gets only a
 * sale that names the group, on the group's own price.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

const VALID_CARD = '6037991234567893';
const VALID_IBAN = 'IR050170000000123456789012';
const SHIPPING = '500000';

export async function runStorefrontSaleOrdersV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_sales_v12_p11b';
  if (!shouldRun(id, 'v12', 'phase11', 'storefront', 'sales', 'orders', 'discounts', 'money', 'security')) return results;

  const name = 'v12 phase 11b: a live sale shows on the Storefront API with only its price, struck base, percent and last day; the quote and the order pay it, a code skips the sale lines, the proforma keeps the base price with the sale as the line discount, the order keeps its sale total, and a group gets only its own sales';
  const tStart = Date.now();
  const tag = String(Date.now()).slice(-7);
  const itemIds: number[] = [];
  const saleIds: number[] = [];
  const codeIds: number[] = [];
  let bankId: number | null = null;
  let methodId: number | null = null;
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestItem } = await import('../fixtures/factories.js');
    const app = await getTestApp();
    const admin: Session = await getAdminSession();
    const erp = {
      get: (url: string) => request(app).get(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
    };
    const wrong: string[] = [];

    // the setup: a retail and a group list, earrings (1,000,000) and a necklace (2,000,000), a flat method, ordering on
    const retailList = `تکی حراج سفارش ${tag}`;
    const groupList = `عمده حراج سفارش ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = [...('titles' in current ? current.titles : []), retailList, groupList];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify(strategies) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify(strategies) } });
    invalidateSettingsCache();
    const [warehouse] = await orm.select({ code: warehouses.code }).from(warehouses).where(eq(warehouses.isActive, 1)).orderBy(asc(warehouses.id)).limit(1);
    const earrings = await createTestItem({ name: `گوشوارهٔ حراج سفارش ${tag}`, code: `SSO-A-${tag}`, stocks: { '': 10 } });
    const necklace = await createTestItem({ name: `گردنبند حراج سفارش ${tag}`, code: `SSO-B-${tag}`, stocks: { '': 10 } });
    const ring = await createTestItem({ name: `انگشتر حراج سفارش ${tag}`, code: `SSO-C-${tag}`, stocks: { '': 10 } });
    itemIds.push(earrings.id, necklace.id, ring.id);
    await orm.insert(itemPrices).values([
      { itemId: earrings.id, title: retailList, price: money('1000000'), currency: 'IRR' },
      { itemId: necklace.id, title: retailList, price: money('2000000'), currency: 'IRR' },
      { itemId: ring.id, title: retailList, price: money('900000'), currency: 'IRR' },
      { itemId: earrings.id, title: groupList, price: money('800000'), currency: 'IRR' },
      { itemId: necklace.id, title: groupList, price: money('1600000'), currency: 'IRR' },
    ]);
    const [ledger] = await orm.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.code, '1001'), eq(accounts.isDeleted, 0)));
    const [bank] = await orm.insert(bankAccounts).values({
      code: `ERP-TEST-SSO-${tag}`, title: 'ERP-TEST-MARKER حساب دریافت سایت', type: 'bank', currency: 'IRR',
      accountId: ledger?.id ?? null, initialBalance: money(0), currentBalance: money(0),
    }).returning({ id: bankAccounts.id });
    bankId = bank.id;
    const read = await erp.get('/api/storefront/settings');
    if (read.status !== 200) throw new Error(`GET settings: ${read.status}`);
    const saved = await erp.put('/api/storefront/settings', {
      cardNumber: VALID_CARD, cardHolder: 'گالری پاپیتال', bankName: 'ملت', iban: VALID_IBAN, freeShippingThreshold: '',
      reservationHours: 24, retailPriceList: retailList, wholesalePriceList: '', lowStockThreshold: 0, stockDisplay: 'count',
      warehouseCode: warehouse.code, whatsappNumber: '', whatsappEnabled: false, enabled: true, ordersEnabled: true, treasuryAccountId: bank.id,
      openOrdersPerPhone: 3, version: Number(read.body.data.version),
    });
    if (saved.status !== 200) throw new Error(`save settings: ${saved.status} ${JSON.stringify(saved.body)}`);
    const made = await erp.post('/api/storefront/api-key');
    if (made.status !== 201) throw new Error(`POST api-key: ${made.status}`);
    const apiKey = String(made.body.data?.apiKey ?? '');
    const site = {
      get: (url: string) => request(app).get(url).set('Authorization', `Bearer ${apiKey}`),
      post: (url: string, body: Body) => request(app).post(url).set('Authorization', `Bearer ${apiKey}`).send(body),
    };
    const method = await erp.post('/api/storefront/shipping-methods', {
      code: `sso-${tag}`, title: 'پست آزمون حراج', description: '', pricing: 'flat', flatRate: SHIPPING, isActive: true,
      isFreeShippingEligible: false, sortOrder: 1, rates: [],
    });
    if (method.status !== 201) throw new Error(`create shipping: ${method.status} ${JSON.stringify(method.body)}`);
    methodId = Number(method.body.data.id);
    const slugA = `sale-earrings-${tag}`;
    const slugB = `sale-necklace-${tag}`;
    const slugC = `sale-ring-${tag}`;
    for (const [itemId, slug] of [[earrings.id, slugA], [necklace.id, slugB], [ring.id, slugC]] as const) {
      const pub = await erp.put(`/api/storefront/products/${itemId}`, { published: true, slug, seoTitle: '', seoDescription: '', sortOrder: 0, version: 0 });
      if (pub.status !== 200) throw new Error(`publish: ${pub.status} ${JSON.stringify(pub.body)}`);
    }
    const code = await erp.post('/api/storefront/discounts', {
      code: `SALE${tag}`, title: 'کد آزمون حراج', kind: 'percent', percent: 10, amount: '0', maxDiscount: '0', minOrderAmount: '0',
      startsOn: '', endsOn: '', usageLimit: 0, perBuyerLimit: 0, forRetail: true, groupIds: [], accountsOnly: false, firstOrderOnly: false, isActive: true,
    });
    if (code.status !== 201) throw new Error(`create code: ${code.status} ${JSON.stringify(code.body)}`);
    codeIds.push(Number(code.body.data.id));
    const amountCode = await erp.post('/api/storefront/discounts', {
      code: `SAMT${tag}`, title: 'کد مبلغی آزمون حراج', kind: 'amount', percent: 0, amount: '100000', maxDiscount: '0', minOrderAmount: '1500000',
      startsOn: '', endsOn: '', usageLimit: 0, perBuyerLimit: 0, forRetail: true, groupIds: [], accountsOnly: false, firstOrderOnly: false, isActive: true,
    });
    if (amountCode.status !== 201) throw new Error(`create amount code: ${amountCode.status} ${JSON.stringify(amountCode.body)}`);
    codeIds.push(Number(amountCode.body.data.id));

    // the sales: 15% on the earrings, live; and three that change nothing: 50% off, 60% yet to start, 70% over
    const today = await businessTodayIsoDate();
    const dayFrom = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    const ends = dayFrom(4);
    const groupId = 900_000 + Number(tag.slice(-5));
    const insertSale = async (values: Partial<typeof storefrontSales.$inferInsert>) => {
      const [row] = await orm.insert(storefrontSales).values({
        title: `نام درونی حراج ${tag}`, percent: 15, scope: 'items', itemIds: [earrings.id], category: '', collection: '', groupIds: [],
        startsOn: today, endsOn: ends, isActive: 1, ...values,
      }).returning({ id: storefrontSales.id });
      saleIds.push(row.id);
      return row.id;
    };
    await insertSale({});
    await insertSale({ percent: 50, isActive: 0 });
    const groupSale = await insertSale({ percent: 25, groupIds: [groupId], startsOn: dayFrom(1), endsOn: dayFrom(6) });
    await insertSale({ percent: 70, startsOn: dayFrom(-6), endsOn: dayFrom(-1) });
    forgetOnSale();

    // 1) the Storefront API: the sale's price, its base struck with the sale's «٪», its last day, and nothing else of it
    const product = (await site.get(`/api/storefront/v1/products/${slugA}`)).body.data as Body | undefined;
    if (product?.retailPrice !== '850000' || product?.compareAtPrice !== '1000000' || product?.discountPercent !== 15 || product?.saleEndsOn !== ends) {
      wrong.push(`the product on sale: ${JSON.stringify(product && { retailPrice: product.retailPrice, compareAtPrice: product.compareAtPrice, discountPercent: product.discountPercent, saleEndsOn: product.saleEndsOn })}`);
    }
    const leaked = JSON.stringify(product ?? {});
    if (leaked.includes(`نام درونی حراج ${tag}`) || /"(saleId|sale|groupIds)"/.test(leaked)) wrong.push('the product answer told more of the sale than its last day');
    const plain = (await site.get(`/api/storefront/v1/products/${slugB}`)).body.data as Body | undefined;
    if (plain?.retailPrice !== '2000000' || plain?.compareAtPrice !== null || plain?.saleEndsOn !== null) wrong.push(`the product without a sale: ${JSON.stringify(plain)}`);
    const listed = ((await site.get(`/api/storefront/v1/products?q=${encodeURIComponent(`SSO-A-${tag}`)}`)).body.data ?? []) as Body[];
    if (listed[0]?.retailPrice !== '850000' || listed[0]?.saleEndsOn !== ends) wrong.push(`the catalog card: ${JSON.stringify(listed[0])}`);
    // the list sorts by the price it shows (§8.3 item 8): the earrings at 850,000 before the ring at 900,000
    const byPrice = ((await site.get(`/api/storefront/v1/products?q=${tag}&sort=price_asc`)).body.data ?? []) as Body[];
    if (byPrice.map(c => c.slug).join(',') !== [slugA, slugC, slugB].join(',')) wrong.push(`sorted by price: ${byPrice.map(c => `${c.slug} ${c.retailPrice}`).join(', ')}`);
    const fed = ((await site.get('/api/storefront/v1/feed')).body.data ?? []) as Body[];
    const fedA = fed.find(f => f.slug === slugA);
    if (fedA?.retailPrice !== '850000' || fedA?.compareAtPrice !== '1000000' || fedA?.saleEndsOn !== ends || fed.find(f => f.slug === slugC)?.saleEndsOn !== null) {
      wrong.push(`the feed: ${JSON.stringify(fedA)} ${JSON.stringify(fed.find(f => f.slug === slugC))}`);
    }

    // 2) the quote: the sale line at its price, the code on the necklace only (10% of 2,000,000), the sale total apart
    const lines = [{ slug: slugA, quantity: 2 }, { slug: slugB, quantity: 1 }];
    const quote = await site.post('/api/storefront/v1/shipping/quote', { province: 'تهران', lines, discountCode: `sale${tag}` });
    const q = quote.body.data as Body | undefined;
    const qLines = (q?.lines ?? []) as Body[];
    if (quote.status !== 200 || q?.itemsAmount !== '3700000' || q?.saleAmount !== '300000' || (q?.discount as Body | null)?.amount !== '200000'
      || JSON.stringify(qLines) !== JSON.stringify([
        { slug: slugA, quantity: 2, amount: '1700000', listAmount: '2000000', saleEndsOn: ends },
        { slug: slugB, quantity: 1, amount: '2000000', listAmount: '2000000', saleEndsOn: null },
      ])) {
      wrong.push(`the quote: ${quote.status} ${JSON.stringify(quote.body).slice(0, 600)}`);
    }
    const onlySale = await site.post('/api/storefront/v1/shipping/quote', { province: 'تهران', lines: [{ slug: slugA, quantity: 1 }], discountCode: `SALE${tag}` });
    if (onlySale.status !== 422 || onlySale.body.details?.field !== 'discountCode' || !String(onlySale.body.error).includes('حراجی')) {
      wrong.push(`a code on a cart all on sale: ${onlySale.status} ${JSON.stringify(onlySale.body)}`);
    }

    // a code's minimum is measured on the lines without a sale: 1,700,000 on sale and 900,000 without is short of 1,500,000
    const short = await site.post('/api/storefront/v1/shipping/quote', { province: 'تهران', lines: [{ slug: slugA, quantity: 2 }, { slug: slugC, quantity: 1 }], discountCode: `SAMT${tag}` });
    if (short.status !== 422 || !String(short.body.error).includes('بی کالاهای حراجی')) wrong.push(`an amount code short of its minimum without the sale lines: ${short.status} ${JSON.stringify(short.body)}`);
    const enough = await site.post('/api/storefront/v1/shipping/quote', { province: 'تهران', lines: [{ slug: slugA, quantity: 2 }, { slug: slugC, quantity: 2 }], discountCode: `SAMT${tag}` });
    if (enough.status !== 200 || enough.body.data?.discount?.amount !== '100000') wrong.push(`an amount code at its minimum without the sale lines: ${enough.status} ${JSON.stringify(enough.body)}`);

    // 3) the order: the proforma keeps the base prices, the sale and the code as the lines' discounts; the order its sale total
    const placed = await site.post('/api/storefront/v1/orders', {
      requestKey: `rk-sso-${tag}-checkout`, recipientName: `خریدار حراج ${tag}`, phone: `0912${tag}`, province: 'تهران', city: 'تهران',
      address: 'خیابان آزمون، پلاک ۳', postalCode: '1234567890', note: '', shippingMethod: `sso-${tag}`, lines, discountCode: `SALE${tag}`,
    });
    if (placed.status !== 201) throw new Error(`place: ${placed.status} ${JSON.stringify(placed.body)}`);
    const order = placed.body.data.order as Body;
    if (order.itemsAmount !== '3700000' || order.saleAmount !== '300000' || (order.discount as Body | null)?.amount !== '200000' || order.payableAmount !== '4000000') {
      wrong.push(`the order's sums: ${JSON.stringify({ items: order.itemsAmount, sale: order.saleAmount, discount: order.discount, payable: order.payableAmount })}`);
    }
    const orderLines = (order.lines ?? []) as Body[];
    if (orderLines[0]?.unitPrice !== '1000000' || orderLines[0]?.lineAmount !== '1700000' || orderLines[1]?.unitPrice !== '2000000' || orderLines[1]?.lineAmount !== '1800000') {
      wrong.push(`the order's lines: ${JSON.stringify(orderLines)}`);
    }
    const [row] = await orm.select().from(storefrontOrders).where(eq(storefrontOrders.orderNumber, String(order.number)));
    if (!fin(row?.saleAmount ?? 0).equals(fin('300000')) || !fin(row?.itemsAmount ?? 0).equals(fin('3700000'))) {
      wrong.push(`the order row: sale ${row?.saleAmount} items ${row?.itemsAmount}`);
    }
    const docLines = await orm.select({ itemId: documentItems.itemId, unitPrice: documentItems.unitPrice, discount: documentItems.discount }).from(documentItems)
      .where(and(eq(documentItems.documentId, row.documentId), eq(documentItems.isDeleted, 0))).orderBy(asc(documentItems.id));
    const docA = docLines.find(l => l.itemId === earrings.id);
    const docB = docLines.find(l => l.itemId === necklace.id);
    if (!fin(docA?.unitPrice ?? 0).equals(fin('1000000')) || !fin(docA?.discount ?? 0).equals(fin('300000'))
      || !fin(docB?.unitPrice ?? 0).equals(fin('2000000')) || !fin(docB?.discount ?? 0).equals(fin('200000'))) {
      wrong.push(`the proforma lines: ${JSON.stringify(docLines)}`);
    }
    const adminView = (await erp.get(`/api/storefront/orders/${row.id}`)).body.data as Body | undefined;
    if (adminView?.saleAmount !== '300000' || adminView?.itemsAmount !== '3700000') wrong.push(`the ERP's order: ${adminView?.saleAmount} ${adminView?.itemsAmount}`);

    // 4) a group's buyer: no sale until one names the group, then that sale on the group's own price
    const settings = await storefrontSettingValues(orm);
    const group = { id: groupId, priceList: groupList, catalogScope: 'all', collections: [], minLineQuantity: 0, minOrderAmount: money('0') };
    const before = await priceCart(orm, settings, [{ slug: slugA, quantity: 1 }], group);
    if (before.lines[0]?.unitPrice !== '800000' || before.lines[0]?.sale !== null || before.saleAmount !== '0') {
      wrong.push(`a group's cart without its sale: ${JSON.stringify({ unit: before.lines[0]?.unitPrice, sale: before.saleAmount })}`);
    }
    await orm.update(storefrontSales).set({ startsOn: today }).where(eq(storefrontSales.id, groupSale));
    const after = await priceCart(orm, settings, [{ slug: slugA, quantity: 2 }], group);
    if (after.lines[0]?.basePrice !== '800000' || after.lines[0]?.unitPrice !== '600000' || after.saleAmount !== '400000' || after.codeableAmount !== '0') {
      wrong.push(`a group's cart with its sale: ${JSON.stringify({ base: after.lines[0]?.basePrice, unit: after.lines[0]?.unitPrice, sale: after.saleAmount })}`);
    }
    // a retail buyer gets the lower of the two live sales (every sale reaches retail buyers)
    const retail = await priceCart(orm, settings, [{ slug: slugA, quantity: 1 }]);
    if (retail.lines[0]?.unitPrice !== '750000' || retail.saleAmount !== '250000') wrong.push(`the retail cart with two sales: ${retail.lines[0]?.unitPrice} ${retail.saleAmount}`);

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'the Storefront API sent the sale price, its base struck with 15% and the last day, and no name, id or group of the sale; a sale off, yet to start or over changed nothing; the quote priced the sale line at its price, the code took 10% of the necklace only and a cart all on sale was refused a code; the order kept items 3,700,000, sale 300,000, code 200,000 and payable 4,000,000, its proforma the base prices with the sale and the code as line discounts; a group got no sale until one named it, then 25% off its own price, and a retail buyer got the lower of two live sales',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? `${err.message} ${err.stack ?? ''}` : String(err),
    }));
  } finally {
    if (saleIds.length > 0) await orm.delete(storefrontSales).where(inArray(storefrontSales.id, saleIds)).catch(() => undefined);
    forgetOnSale();
    if (itemIds.length > 0) {
      const orderRows = await orm.select({ id: storefrontOrders.id }).from(storefrontOrders).where(like(storefrontOrders.recipientName, `خریدار حراج ${tag}`)).catch(() => []);
      const orderIds = orderRows.map(o => o.id);
      if (orderIds.length > 0) {
        await orm.delete(storefrontDiscountRedemptions).where(inArray(storefrontDiscountRedemptions.orderId, orderIds)).catch(() => undefined);
        await orm.delete(storefrontPaymentReceipts).where(inArray(storefrontPaymentReceipts.orderId, orderIds)).catch(() => undefined);
        await orm.delete(storefrontOrders).where(inArray(storefrontOrders.id, orderIds)).catch(() => undefined);
      }
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
    if (codeIds.length > 0) await orm.delete(storefrontDiscountCodes).where(inArray(storefrontDiscountCodes.id, codeIds)).catch(() => undefined);
    if (methodId !== null) await orm.update(storefrontShippingMethods).set({ isDeleted: 1 }).where(eq(storefrontShippingMethods.id, methodId)).catch(() => undefined);
    if (bankId !== null) await orm.update(bankAccounts).set({ isActive: 0, isDeleted: 1 }).where(eq(bankAccounts.id, bankId)).catch(() => undefined);
    await orm.delete(appSettings).where(like(appSettings.key, 'sf\\_%')).catch(() => undefined);
    if (savedSettings.length > 0) await orm.insert(appSettings).values(savedSettings).catch(() => undefined);
    if (savedStrategies.length > 0) {
      await orm.update(appSettings).set({ value: savedStrategies[0].value }).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    } else {
      await orm.delete(appSettings).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    }
    invalidateSettingsCache();
  }
  return results;
}
