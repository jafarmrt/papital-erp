import request from 'supertest';
import { eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import {
  appSettings, customers, documents, itemPrices, items, storefrontBuyerAccounts, storefrontOrders, storefrontPages, storefrontProducts, storefrontReviews,
} from '../../db/schema.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { money } from '../../lib/money.js';
import { forgetOnSale } from '../../services/storefront/storefrontOnSaleCache.js';

/**
 * Site design piece 18 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.14): a «نظر خریداران» part of the page builder, on
 * real Express routes and PostgreSQL. The site gets the newest accepted reviews with a text of products on the site now,
 * three or six, each with the first name it was written under, its stars, text, day and the product's address and name;
 * never a review waiting, rejected, removed, without a text, or of a product off the site, and nothing of an account,
 * order or id. With «نظر خریداران روی سایت باشد» off, or fewer than two to show, the part is not sent. A count other than
 * three or six, or a review written into the part, is refused.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;
const HOUR_MS = 3_600_000;

export async function runStorefrontPageReviewsV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_page_reviews_v12_design18';
  if (!shouldRun(id, 'v12', 'design', 'storefront', 'pages', 'reviews', 'security')) return results;

  const name = 'site design piece 18: a reviews part sends the newest accepted reviews with a text of products on the site, three or six, by first name only, and nothing while the reviews are off or fewer than two';
  const tStart = Date.now();
  const wrong: string[] = [];
  const tag = String(Date.now()).slice(-7);
  const itemIds: number[] = [];
  const pageIds: number[] = [];
  const accountIds: number[] = [];
  let orderId: number | null = null;
  let documentId: number | null = null;
  let customerId: number | null = null;
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestItem, createTestCustomer, createTestDocument } = await import('../fixtures/factories.js');
    const app = await getTestApp();
    const admin: Session = await getAdminSession();
    const erp = {
      get: (url: string) => request(app).get(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
    };

    // the shop: a retail list, two products on the site (X, Y) and one off it (Z); the reviews' switch off
    const retailList = `تکی بخش نظر ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = 'titles' in current ? current.titles : [];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify([...strategies, retailList]) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify([...strategies, retailList]) } });
    await orm.delete(appSettings).where(eq(appSettings.key, 'sf_reviews_enabled'));
    invalidateSettingsCache();
    const base = (await erp.get('/api/storefront/settings')).body.data;
    const on = await erp.put('/api/storefront/settings', {
      cardNumber: '', cardHolder: '', bankName: '', iban: '', freeShippingThreshold: '', reservationHours: 24, retailPriceList: retailList,
      wholesalePriceList: '', lowStockThreshold: 3, stockDisplay: 'count', warehouseCode: '', whatsappNumber: '', whatsappEnabled: false,
      enabled: true, ordersEnabled: false, treasuryAccountId: 0, openOrdersPerPhone: 3, version: base.version,
    });
    if (on.status !== 200) throw new Error(`turning the site on: ${on.status} ${JSON.stringify(on.body)}`);
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    let ip = 10;
    // its own site-server address, so these reads never spend the API's shared per-minute limit of the next tests
    const site = (url: string) => request(app).get(`/api/storefront/v1${url}`)
      .set('X-Forwarded-For', '10.45.1.1').set('X-Storefront-Client-IP', `10.45.0.${ip++}`).set('Authorization', `Bearer ${apiKey}`);

    const product: Record<'X' | 'Y' | 'Z', { id: number; slug: string; name: string }> = {} as never;
    for (const letter of ['X', 'Y', 'Z'] as const) {
      const item = await createTestItem({ name: `گلدان نظر ${letter} ${tag}`, code: `SF-PR${letter}-${tag}`, stocks: { '': 5 } });
      itemIds.push(item.id);
      product[letter] = { id: item.id, slug: `page-review-${letter.toLowerCase()}-${tag}`, name: `گلدان نظر ${letter} ${tag}` };
      await orm.insert(itemPrices).values({ itemId: item.id, title: retailList, price: money('3000000'), currency: 'IRR' });
      if (letter !== 'Z') {
        const res = await erp.put(`/api/storefront/products/${item.id}`, { published: true, slug: product[letter].slug, seoTitle: '', seoDescription: '', sortOrder: 0, version: 0 });
        if (res.status !== 200) throw new Error(`putting ${letter} on the site: ${res.status} ${JSON.stringify(res.body)}`);
      }
    }
    forgetOnSale();

    // the buyers and one delivered order the reviews name (written straight to the tables: the writing itself is 12e's)
    const customer = await createTestCustomer({ name: `خریدار بخش نظر ${tag}` });
    customerId = customer.id;
    const { document } = await createTestDocument({ buyerName: `خریدار بخش نظر ${tag}` });
    documentId = document.id;
    const [order] = await orm.insert(storefrontOrders).values({
      orderNumber: `98${tag}`, accessSalt: 'a'.repeat(32), requestKey: `page-review-${tag}`, requestHash: 'b'.repeat(64), documentId: document.id, customerId: customer.id, status: 'delivered', deliveredAt: new Date().toISOString(),
      recipientName: 'گیرنده', phone: `0917${tag}`, phoneKey: `917${tag}`, province: 'تهران', city: 'تهران', address: 'نشانی آزمون', postalCode: '1234567890',
      shippingMethodCode: 'post', shippingMethodTitle: 'پست', itemsAmount: money('3000000'), payableAmount: money('3000000'), reserveUntil: new Date().toISOString(),
    }).returning({ id: storefrontOrders.id });
    orderId = order.id;
    const accounts: number[] = [];
    for (let n = 1; n <= 6; n++) {
      const [account] = await orm.insert(storefrontBuyerAccounts).values({ name: `مریم${n} سادات آزمونی ${tag}`, phone: `091${tag}${n}`, phoneKey: `91${tag}${n}` }).returning({ id: storefrontBuyerAccounts.id });
      accounts.push(account.id);
    }
    accountIds.push(...accounts);
    const ago = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString();
    const write = (account: number, letter: 'X' | 'Y' | 'Z', body: string, hours: number, over: Partial<typeof storefrontReviews.$inferInsert> = {}) => orm.insert(storefrontReviews).values({
      accountId: accounts[account - 1], itemId: product[letter].id, orderId: order.id, productName: product[letter].name, productSlug: product[letter].slug,
      stars: 1 + (Math.floor(hours) % 5), body, displayName: `مریم${account}`, status: 'accepted', writtenAt: ago(hours), ...over,
    }).returning({ id: storefrontReviews.id });
    // seven to show, R1 the newest
    await write(1, 'X', `نوشتهٔ R1 ${tag}`, 1);
    await write(1, 'Y', `نوشتهٔ R2 ${tag}`, 2);
    await write(2, 'Y', `نوشتهٔ R3 ${tag}`, 3);
    await write(5, 'X', `نوشتهٔ R4 ${tag}`, 4);
    await write(5, 'Y', `نوشتهٔ R5 ${tag}`, 5);
    await write(6, 'X', `نوشتهٔ R6 ${tag}`, 6);
    await write(6, 'Y', `نوشتهٔ R7 ${tag}`, 7);
    // newer, and none of them to show: no text, a blank one, waiting, rejected, removed, of a product off the site
    await write(2, 'X', '', 0.1);
    // only unseen marks (a zero-width joiner of a Persian keyboard): no text to the site either
    await write(4, 'Y', ' \u200c \u200b ', 0.2);
    await write(3, 'X', `منتظر ${tag}`, 0.3, { status: 'pending' });
    await write(3, 'Y', `ردشده ${tag}`, 0.4, { status: 'rejected' });
    await write(4, 'X', `پاک‌شده ${tag}`, 0.5, { isDeleted: 1 });
    await write(1, 'Z', `بیرون از سایت ${tag}`, 0.6);

    // a page with the part, between two texts
    const made = await erp.post('/api/storefront/pages', { title: `نظرها ${tag}`, slug: `page-reviews-${tag}`, template: null });
    const pageId = Number(made.body.data?.id);
    pageIds.push(pageId);
    const text = { kind: 'text', background: 'white', doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'سلام' }] }] } };
    const part = (over: Body = {}) => ({ kind: 'reviews', background: 'cream', title: 'خریداران چه گفته‌اند', count: 3, ...over });
    const draft = (sections: unknown[], version: number) => ({ title: `نظرها ${tag}`, slug: `page-reviews-${tag}`, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections, version });
    let version = Number(made.body.data?.version ?? 1);
    const publish = async (sections: unknown[]) => {
      const saved = await erp.put(`/api/storefront/pages/${pageId}`, draft(sections, version));
      if (saved.status !== 200) throw new Error(`saving the page: ${saved.status} ${JSON.stringify(saved.body)}`);
      const published = await erp.post(`/api/storefront/pages/${pageId}/publish`, { version: saved.body.data?.version });
      if (published.status !== 200) throw new Error(`publishing the page: ${published.status} ${JSON.stringify(published.body)}`);
      version = Number(published.body.data?.version);
    };
    const shown = async () => {
      const answer = await site(`/pages/page-reviews-${tag}`);
      if (answer.status !== 200) throw new Error(`reading the page: ${answer.status} ${JSON.stringify(answer.body)}`);
      const sections = (answer.body.data?.sections ?? []) as Body[];
      return { kinds: sections.map(s => s.kind).join(','), part: sections.find(s => s.kind === 'reviews') as (Body & { reviews: Body[] }) | undefined, raw: JSON.stringify(answer.body) };
    };
    const which = (reviews: Body[] | undefined) => (reviews ?? []).map(r => String(r.text).match(/R\d/)?.[0] ?? `?${String(r.text)}`).join(',');

    // 1) what is refused
    for (const [what, section, code] of [
      ['a count of four', part({ count: 4 }), 'STOREFRONT_PAGE_FIELD_INVALID'],
      ['a count as text', part({ count: '6' }), 'STOREFRONT_PAGE_FIELD_INVALID'],
      ['a review written into the part', part({ reviews: [{ name: 'ساختگی', stars: 5, text: 'عالی' }] }), 'STOREFRONT_PAGE_FIELD_UNKNOWN'],
    ] as const) {
      const res = await erp.put(`/api/storefront/pages/${pageId}`, draft([section], version));
      if (res.status !== 422 || res.body.code !== code) wrong.push(`${what}: ${res.status} ${res.body.code}`);
    }

    // 2) the switch off: the page goes out without the part
    await publish([text, part(), text]);
    const off = await shown();
    if (off.kinds !== 'text,text' || off.raw.includes(`R1 ${tag}`)) wrong.push(`the switch off: ${off.kinds}`);

    // 3) on: the three newest to show, and only what the product page shows of each
    await orm.insert(appSettings).values({ key: 'sf_reviews_enabled', value: '1' }).onConflictDoUpdate({ target: appSettings.key, set: { value: '1' } });
    invalidateSettingsCache();
    const three = await shown();
    if (three.kinds !== 'text,reviews,text' || which(three.part?.reviews) !== 'R1,R2,R3') wrong.push(`three: ${three.kinds} ${which(three.part?.reviews)}`);
    const keys = (value: unknown) => Object.keys((value ?? {}) as Body).sort().join(',');
    if (keys(three.part) !== 'background,kind,reviews,title' || three.part?.title !== 'خریداران چه گفته‌اند' || three.part?.background !== 'cream') wrong.push(`the part's keys: ${keys(three.part)}`);
    const first = three.part?.reviews?.[0] ?? {};
    if (keys(first) !== 'day,name,product,stars,text' || keys(first.product) !== 'name,slug') wrong.push(`a review's keys: ${keys(first)} / ${keys(first.product)}`);
    if (first.name !== 'مریم1' || first.stars !== 2 || !/^\d{4}-\d{2}-\d{2}$/.test(String(first.day))
      || JSON.stringify(first.product) !== JSON.stringify({ slug: product.X.slug, name: product.X.name })) wrong.push(`the first review: ${JSON.stringify(first)}`);
    // no account, order, id, phone or full name leaves
    if (/سادات|accountId|orderId|itemId|"id"|091\d{8}|98\d{7}/.test(three.raw.replace(/"slug":"[^"]*"/g, ''))) wrong.push(`something of the buyer or order left: ${three.raw.slice(0, 400)}`);

    // 4) six
    await publish([text, part({ count: 6 }), text]);
    const six = await shown();
    if (which(six.part?.reviews) !== 'R1,R2,R3,R4,R5,R6') wrong.push(`six: ${which(six.part?.reviews)}`);

    // 5) with fewer than two to show, the part is not sent; with two it is
    const keep = (await orm.select({ id: storefrontReviews.id, body: storefrontReviews.body }).from(storefrontReviews).where(inArray(storefrontReviews.accountId, accounts)))
      .filter(r => /R[2-7] /.test(r.body)).map(r => r.id);
    await orm.update(storefrontReviews).set({ status: 'pending' }).where(inArray(storefrontReviews.id, keep));
    const one = await shown();
    if (one.kinds !== 'text,text') wrong.push(`one to show: ${one.kinds}`);
    await orm.update(storefrontReviews).set({ status: 'accepted' }).where(inArray(storefrontReviews.id, keep.slice(0, 1)));
    const two = await shown();
    if (two.kinds !== 'text,reviews,text' || (two.part?.reviews ?? []).length !== 2) wrong.push(`two to show: ${two.kinds} ${which(two.part?.reviews)}`);

    // 6) a product taken off the site takes its reviews with it
    await orm.update(storefrontReviews).set({ status: 'accepted' }).where(inArray(storefrontReviews.id, keep));
    const off2 = await erp.put(`/api/storefront/products/${product.Y.id}`, {
      published: false, slug: product.Y.slug, seoTitle: '', seoDescription: '', sortOrder: 0,
      version: Number((await orm.select({ version: storefrontProducts.version }).from(storefrontProducts).where(eq(storefrontProducts.itemId, product.Y.id)))[0]?.version ?? 0),
    });
    if (off2.status !== 200) throw new Error(`taking Y off the site: ${off2.status} ${JSON.stringify(off2.body)}`);
    forgetOnSale();
    const onlyX = await shown();
    if (which(onlyX.part?.reviews) !== 'R1,R4,R6') wrong.push(`Y off the site: ${which(onlyX.part?.reviews)}`);

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: ((told: string) => (wrong.length > 0 && told !== wrong.join('; ') ? `${wrong.join('; ')}; ${told}` : told))(err instanceof Error ? `${err.message}${err.cause ? ` (${String((err.cause as Error).message ?? err.cause)})` : ''}` : String(err)),
    }));
  } finally {
    if (accountIds.length > 0) await orm.delete(storefrontReviews).where(inArray(storefrontReviews.accountId, accountIds)).catch(() => undefined);
    if (orderId !== null) await orm.delete(storefrontOrders).where(eq(storefrontOrders.id, orderId)).catch(() => undefined);
    if (accountIds.length > 0) await orm.delete(storefrontBuyerAccounts).where(inArray(storefrontBuyerAccounts.id, accountIds)).catch(() => undefined);
    if (documentId !== null) await orm.update(documents).set({ isDeleted: 1 }).where(eq(documents.id, documentId)).catch(() => undefined);
    if (customerId !== null) await orm.update(customers).set({ isDeleted: 1 }).where(eq(customers.id, customerId)).catch(() => undefined);
    if (pageIds.length > 0) await orm.delete(storefrontPages).where(inArray(storefrontPages.id, pageIds)).catch(() => undefined);
    if (itemIds.length > 0) {
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
    await orm.delete(appSettings).where(eq(appSettings.key, 'sf_reviews_enabled')).catch(() => undefined);
    for (const saved of savedSettings) await orm.insert(appSettings).values(saved).onConflictDoUpdate({ target: appSettings.key, set: { value: saved.value } }).catch(() => undefined);
    if (savedStrategies[0]) await orm.update(appSettings).set({ value: savedStrategies[0].value }).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    invalidateSettingsCache();
    forgetOnSale();
  }
  return results;
}
