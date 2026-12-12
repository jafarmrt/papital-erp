import request from 'supertest';
import { and, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import {
  accounts, appSettings, bankAccounts, customers, documentItems, itemPrices, items, mediaAssets, mediaSections, notifications, storefrontBuyerAccounts,
  storefrontBuyerSessions, storefrontOrders, storefrontPaymentReceipts, storefrontProducts, storefrontShippingMethods, storefrontSmsMessages,
} from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { phoneMatchKey } from '../../lib/search/phoneMatchKey.js';
import { serverTimestampToUtcIso } from '../../lib/serverTimestamp.js';

/**
 * Site review fixes (docs/roadmap/V12_SITE_REVIEW_FIX_START_PLAN.md), on real Express routes and PostgreSQL.
 * Fix 1a: every server time the site and the ERP's site screens read carries a Z and names the moment the database
 * holds, so neither shows an order, its payment deadline or a receipt 3.5 hours early.
 * Fix 1b: a correlated subquery in a join-less select names the outer row's column with its table, so «سفارش‌های من»
 * counts each order's own lines, «رسید در انتظار بررسی» marks only the order with a pending receipt, and each media
 * section counts its own live files.
 */

interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

const VALID_CARD = '6037991234567893';
const VALID_IBAN = 'IR050170000000123456789012';
const RETAIL = '12500000';
const PASSWORD = 'رمز-آزمون-1405';
const UTC_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

export async function runStorefrontSiteReviewFixesV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_site_review_fixes_v12';
  if (!shouldRun(id, 'v12', 'storefront', 'orders', 'site-review')) return results;

  const name = 'v12 site review fixes: server times of the site and of the ERP site screens carry a Z; order line counts, the pending-receipt marker and media section counts are each row\'s own';
  const tStart = Date.now();
  const itemIds: number[] = [];
  const phoneKeys: string[] = [];
  let bankId: number | null = null;
  let methodId: number | null = null;
  const sectionIds: number[] = [];
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestItem } = await import('../fixtures/factories.js');
    const app = await getTestApp();
    const as = (s: Session) => ({
      get: (url: string) => request(app).get(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrfToken).send(body),
    });
    const erp = as(await getAdminSession());
    const tag = String(Date.now()).slice(-7);
    const wrong: string[] = [];

    // the setup: a retail list, three published items, shipping, a bank, ordering on
    const retailList = `تکی بازبینی سایت ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = [...('titles' in current ? current.titles : []), retailList];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify(strategies) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify(strategies) } });
    invalidateSettingsCache();
    const slugs: string[] = [];
    for (const n of [1, 2, 3]) {
      const item = await createTestItem({ name: `انگشتر بازبینی ${n} ${tag}`, code: `SFRV-${n}-${tag}`, stocks: { '': 10 } });
      itemIds.push(item.id);
      slugs.push(`ring-review-${n}-${tag}`);
    }
    await orm.insert(itemPrices).values(itemIds.map(itemId => ({ itemId, title: retailList, price: money(RETAIL), currency: 'IRR' })));
    const [ledger] = await orm.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.code, '1001'), eq(accounts.isDeleted, 0)));
    const [bank] = await orm.insert(bankAccounts).values({
      code: `ERP-TEST-SFRV-${tag}`, title: 'ERP-TEST-MARKER حساب دریافت سایت', type: 'bank', currency: 'IRR',
      accountId: ledger?.id ?? null, initialBalance: money(0), currentBalance: money(0),
    }).returning({ id: bankAccounts.id });
    bankId = bank.id;
    const read = await erp.get('/api/storefront/settings');
    if (read.status !== 200) throw new Error(`GET settings: ${read.status}`);
    const saved = await erp.put('/api/storefront/settings', {
      cardNumber: VALID_CARD, cardHolder: 'گالری پاپیتال', bankName: 'ملت', iban: VALID_IBAN, freeShippingThreshold: '',
      reservationHours: 1, retailPriceList: retailList, wholesalePriceList: '', lowStockThreshold: 0, stockDisplay: 'status',
      warehouseCode: '', whatsappNumber: '', whatsappEnabled: false, enabled: true, ordersEnabled: true, treasuryAccountId: bank.id,
      openOrdersPerPhone: 10, version: Number(read.body.data.version),
    });
    if (saved.status !== 200) throw new Error(`save settings: ${saved.status} ${JSON.stringify(saved.body)}`);
    const made = await erp.post('/api/storefront/api-key');
    const apiKey = String(made.body.data?.apiKey ?? '');
    const address = () => `10.${Number(tag.slice(0, 2))}.${Number(tag.slice(2, 4))}.${Math.floor(Math.random() * 250) + 1}`;
    const site = {
      get: (url: string, session = '') => request(app).get(`/api/storefront/v1${url}`).set('Authorization', `Bearer ${apiKey}`).set('X-Buyer-Session', session),
      post: (url: string, body: Body, session = '') => request(app).post(`/api/storefront/v1${url}`).set('Authorization', `Bearer ${apiKey}`)
        .set('X-Buyer-Session', session).set('X-Storefront-Client-IP', address()).send(body),
    };
    const method = await erp.post('/api/storefront/shipping-methods', {
      code: `sfrv-${tag}`, title: 'پست آزمون بازبینی', description: '', pricing: 'flat', flatRate: '500000', isActive: true,
      isFreeShippingEligible: false, sortOrder: 1, rates: [],
    });
    if (method.status !== 201) throw new Error(`create shipping: ${method.status} ${JSON.stringify(method.body)}`);
    methodId = Number(method.body.data.id);
    for (const [i, itemId] of itemIds.entries()) {
      const pub = await erp.put(`/api/storefront/products/${itemId}`, { published: true, slug: slugs[i], seoTitle: '', seoDescription: '', sortOrder: 0, version: 0 });
      if (pub.status !== 200) throw new Error(`publish ${slugs[i]}: ${pub.status} ${JSON.stringify(pub.body)}`);
    }
    const phone = `0915${tag}`;
    phoneKeys.push(phoneMatchKey(phone));
    let rk = 0;
    const order = (lines: Array<{ slug: string; quantity: number }>): Body => ({
      requestKey: `rk-rv-${tag}-${++rk}-checkout`, recipientName: `خریدار بازبینی ${tag}`, phone, province: 'تهران', city: 'تهران',
      address: 'خیابان آزمون، پلاک ۱', postalCode: '1234567890', note: '', shippingMethod: `sfrv-${tag}`, lines,
    });
    const reg = await site.post('/auth/register', { name: `خریدار بازبینی ${tag}`, phone, password: PASSWORD });
    const session = String(reg.body.data?.sessionToken ?? '');
    if (reg.status !== 201) throw new Error(`register: ${reg.status} ${JSON.stringify(reg.body)}`);
    const placed = await site.post('/orders', order([{ slug: slugs[0], quantity: 1 }, { slug: slugs[1], quantity: 2 }]), session);
    if (placed.status !== 201) throw new Error(`order: ${placed.status} ${JSON.stringify(placed.body)}`);
    const number = String(placed.body.data.order.number);
    const [row] = await orm.select().from(storefrontOrders).where(eq(storefrontOrders.orderNumber, number));
    const paid = await site.post(`/account/orders/${number}/receipts`, {
      reference: `RV${tag}`, paidAt: new Date(Date.now() - 60_000).toISOString(), cardLast4: '1234', amount: String(placed.body.data.order.payableAmount),
    }, session);
    if (paid.status !== 201) throw new Error(`receipt: ${paid.status} ${JSON.stringify(paid.body)}`);
    const [receipt] = await orm.select().from(storefrontPaymentReceipts).where(eq(storefrontPaymentReceipts.orderId, row.id));

    // fix 1a: each server time an answer gives is ISO with a Z and is the moment the database holds
    const same = (what: string, sent: unknown, stored: string | null) => {
      if (typeof sent !== 'string' || !UTC_ISO.test(sent) || sent !== serverTimestampToUtcIso(stored)) wrong.push(`${what}: sent ${String(sent)}, stored ${stored}`);
    };
    same('the placed order createdAt', placed.body.data.order.createdAt, row.createdAt);
    same('the placed order payBefore', placed.body.data.order.payBefore, row.reserveUntil);
    const list = await site.get('/account/orders', session);
    same('the account order list createdAt', list.body.data?.data?.[0]?.createdAt, row.createdAt);
    const mine = await site.get(`/account/orders/${number}`, session);
    same('the account order createdAt', mine.body.data?.createdAt, row.createdAt);
    same('the receipt createdAt', mine.body.data?.receipts?.[0]?.createdAt, receipt.createdAt);
    same('the receipt paidAt', mine.body.data?.receipts?.[0]?.paidAt, receipt.paidAt);
    const adminList = await erp.get(`/api/storefront/orders?q=${number}`);
    same('the ERP order list createdAt', adminList.body.data?.[0]?.createdAt, row.createdAt);
    const adminDetail = await erp.get(`/api/storefront/orders/${row.id}`);
    same('the ERP order createdAt', adminDetail.body.data?.createdAt, row.createdAt);
    same('the ERP receipt createdAt', adminDetail.body.data?.receipts?.[0]?.createdAt, receipt.createdAt);
    const [account] = await orm.select().from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.phoneKey, phoneMatchKey(phone)));
    const buyer = await erp.get(`/api/storefront/buyers/${account.id}`);
    same('the ERP buyer createdAt', buyer.body.data?.createdAt, account.createdAt);

    // fix 1b: a second order of the same account with three lines and no receipt
    const second = await site.post('/orders', order([{ slug: slugs[0], quantity: 1 }, { slug: slugs[1], quantity: 1 }, { slug: slugs[2], quantity: 3 }]), session);
    if (second.status !== 201) throw new Error(`second order: ${second.status} ${JSON.stringify(second.body)}`);
    const secondNumber = String(second.body.data.order.number);
    const counts = (await site.get('/account/orders', session)).body.data?.data as Array<{ number: string; itemCount: number }> | undefined;
    const countOf = (n: string) => counts?.find(o => o.number === n)?.itemCount;
    if (countOf(number) !== 2 || countOf(secondNumber) !== 3) wrong.push(`account order line counts: ${countOf(number)} and ${countOf(secondNumber)}, not 2 and 3`);
    const marked = async (n: string) => (await erp.get(`/api/storefront/orders?q=${n}`)).body.data?.find((o: { number: string }) => o.number === n)?.hasPendingReceipt;
    const [withReceipt, without] = [await marked(number), await marked(secondNumber)];
    if (withReceipt !== true || without !== false) wrong.push(`pending receipt markers: ${withReceipt} and ${without}, not true and false`);
    // fix 1b: two media sections with one and two live files (and a removed one)
    const { listLiveSections } = await import('../../services/media/mediaAsset.service.js');
    const sections = await orm.insert(mediaSections).values([1, 2].map(n => ({ title: `ERP-TEST-MARKER بخش بازبینی ${n} ${tag}`, sortOrder: 9000 + n })))
      .returning({ id: mediaSections.id });
    sectionIds.push(...sections.map(r => r.id));
    const file = (sectionId: number, n: number, isDeleted = 0) => ({
      sectionId, kind: 'image', mimeType: 'image/webp', sizeBytes: 1, sha256: `${tag}${n}`.padEnd(64, '0'), isDeleted,
    });
    await orm.insert(mediaAssets).values([file(sectionIds[0], 1), file(sectionIds[1], 2), file(sectionIds[1], 3), file(sectionIds[1], 4, 1)]);
    const live = await listLiveSections(orm);
    const filesOf = (sectionId: number) => live.find(r => r.id === sectionId)?.assetCount;
    if (filesOf(sectionIds[0]) !== 1 || filesOf(sectionIds[1]) !== 2) wrong.push(`media section counts: ${filesOf(sectionIds[0])} and ${filesOf(sectionIds[1])}, not 1 and 2`);

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'the placed order, its payment deadline, the account order list and order, its receipt (sent and paid), the ERP order list and detail and the ERP buyer each gave the stored moment as ISO with a Z; the account listed 2 and 3 lines for its two orders, only the order with a pending receipt was marked, and two media sections counted 1 and 2 live files',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? `${err.message} ${err.stack ?? ''}` : String(err),
    }));
  } finally {
    if (sectionIds.length > 0) {
      await orm.delete(mediaAssets).where(inArray(mediaAssets.sectionId, sectionIds)).catch(() => undefined);
      await orm.delete(mediaSections).where(inArray(mediaSections.id, sectionIds)).catch(() => undefined);
    }
    if (phoneKeys.length > 0) {
      const orderRows = await orm.select({ id: storefrontOrders.id, documentId: storefrontOrders.documentId }).from(storefrontOrders)
        .where(inArray(storefrontOrders.phoneKey, phoneKeys)).catch(() => []);
      const orderIds = orderRows.map(o => o.id);
      if (orderIds.length > 0) {
        await orm.delete(storefrontSmsMessages).where(inArray(storefrontSmsMessages.orderId, orderIds)).catch(() => undefined);
        await orm.delete(storefrontPaymentReceipts).where(inArray(storefrontPaymentReceipts.orderId, orderIds)).catch(() => undefined);
        await orm.delete(storefrontOrders).where(inArray(storefrontOrders.id, orderIds)).catch(() => undefined);
        await orm.update(documentItems).set({ isDeleted: 1 }).where(inArray(documentItems.documentId, orderRows.map(o => o.documentId))).catch(() => undefined);
      }
      const rows = await orm.select({ id: storefrontBuyerAccounts.id, customerId: storefrontBuyerAccounts.customerId }).from(storefrontBuyerAccounts)
        .where(inArray(storefrontBuyerAccounts.phoneKey, phoneKeys)).catch(() => []);
      const ids = rows.map(r => r.id);
      if (ids.length > 0) {
        await orm.delete(storefrontBuyerSessions).where(inArray(storefrontBuyerSessions.accountId, ids)).catch(() => undefined);
        await orm.delete(storefrontBuyerAccounts).where(inArray(storefrontBuyerAccounts.id, ids)).catch(() => undefined);
        for (const r of ids) await orm.delete(notifications).where(eq(notifications.link, `/site-buyers?id=${r}`)).catch(() => undefined);
      }
      const customerIds = rows.map(r => r.customerId).filter((c): c is number => c !== null);
      if (customerIds.length > 0) await orm.update(customers).set({ isDeleted: 1 }).where(inArray(customers.id, customerIds)).catch(() => undefined);
    }
    if (itemIds.length > 0) {
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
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
