import request from 'supertest';
import { eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { appSettings, documentItems, documents, itemPrices, items, storefrontPages, storefrontProducts } from '../../db/schema.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { tehranDayOf } from '../../lib/storefront/storefrontCampaignRules.js';
import { money } from '../../lib/money.js';

/**
 * Site design piece 16 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.12): a «ردیف محصولات» of the page builder with
 * the source «پرفروش‌ها، از فروش واقعی», on real Express routes and PostgreSQL. The order comes from the final sales
 * invoices of the last 30, 60 or 90 days (Tehran), net of returns from sale; an invoice not final or removed counts for
 * nothing; an item no one can buy now, or not on the site, is not in the row; the shop's order fills the rest. The site
 * gets the cards in that order and nothing of the sales (no quantity, no days), with the row's label. A row saved before
 * the piece keeps its shape; a bad range or label is refused.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;
const DAY_MS = 86_400_000;

export async function runStorefrontBestsellersV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_bestsellers_v12_design16';
  if (!shouldRun(id, 'v12', 'design', 'storefront', 'pages', 'reports', 'security')) return results;

  const name = 'site design piece 16: a bestsellers row orders the items in stock on the site by their net sales of the chosen days, fills from the shop order and sends no sales figure';
  const tStart = Date.now();
  const wrong: string[] = [];
  const tag = String(Date.now()).slice(-7);
  const itemIds: number[] = [];
  const docIds: number[] = [];
  const pageIds: number[] = [];
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestItem, createTestDocument } = await import('../fixtures/factories.js');
    const app = await getTestApp();
    const admin: Session = await getAdminSession();
    const erp = {
      get: (url: string) => request(app).get(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
    };

    const retailList = `تکی پرفروش ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = 'titles' in current ? current.titles : [];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify([...strategies, retailList]) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify([...strategies, retailList]) } });
    invalidateSettingsCache();
    const base = (await erp.get('/api/storefront/settings')).body.data;
    const on = await erp.put('/api/storefront/settings', {
      cardNumber: '', cardHolder: '', bankName: '', iban: '', freeShippingThreshold: '', reservationHours: 24, retailPriceList: retailList,
      wholesalePriceList: '', lowStockThreshold: 3, stockDisplay: 'count', warehouseCode: '', whatsappNumber: '', whatsappEnabled: false,
      enabled: true, ordersEnabled: false, treasuryAccountId: 0, openOrdersPerPhone: 3, version: base.version,
    });
    if (on.status !== 200) throw new Error(`turning the site on: ${on.status} ${JSON.stringify(on.body)}`);
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    const site = (url: string) => request(app).get(`/api/storefront/v1${url}`).set('Authorization', `Bearer ${apiKey}`);

    // A to E on the site in stock, in the shop's order E, D, C, B, A; F on the site with nothing to sell; G not on the site
    const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G'] as const;
    const made: Record<string, { id: number; slug: string }> = {};
    for (const [n, letter] of letters.entries()) {
      const item = await createTestItem({ name: `دستبند پرفروش ${letter} ${tag}`, code: `SF-BS${letter}-${tag}`, ...(letter === 'F' ? { stocks: { '': 0 } } : {}) });
      itemIds.push(item.id);
      made[letter] = { id: item.id, slug: `bestseller-${letter.toLowerCase()}-${tag}` };
      await orm.insert(itemPrices).values({ itemId: item.id, title: retailList, price: money('2000000'), currency: 'IRR' });
      if (letter !== 'G') {
        const res = await erp.put(`/api/storefront/products/${item.id}`, { published: true, slug: made[letter].slug, seoTitle: '', seoDescription: '', sortOrder: 10 - n, version: 0 });
        if (res.status !== 200) throw new Error(`putting ${letter} on the site: ${res.status} ${JSON.stringify(res.body)}`);
      }
    }
    const day = (ago: number) => tehranDayOf(new Date(Date.now() - ago * DAY_MS));
    const sell = async (over: Body, lines: Array<[string, number]>) => {
      const { document } = await createTestDocument({ buyerName: `خریدار پرفروش ${tag}`, ...over } as never, lines.map(([letter, quantity]) => ({ itemId: made[letter].id, quantity, unitPrice: 1000 })));
      docIds.push(document.id);
      return document as { id: number };
    };
    // the last 30 days: A 50,000; B 30,000 of which 25,000 came back (net 5,000); C 20,000; F (nothing to sell) and G (off the site) the most
    await sell({ date: day(0) }, [['A', 50_000], ['B', 30_000], ['F', 99_000], ['G', 99_000]]);
    const sold = await sell({ date: day(3) }, [['C', 20_000]]);
    await sell({ date: day(1), type: 'return', returnOfDocumentId: sold.id }, [['B', 25_000]]);
    // what counts for nothing: an invoice not final, a removed one, a purchase
    await sell({ date: day(2), status: 'draft' }, [['E', 900_000]]);
    await sell({ date: day(2), isDeleted: 1 }, [['E', 900_000]]);
    await sell({ date: day(2), type: 'purchase' }, [['E', 900_000]]);
    // D sold 80,000 70 days ago: in the last 90 days, not the last 30
    await sell({ date: day(70) }, [['D', 80_000]]);

    // a page with the row, published
    const made1 = await erp.post('/api/storefront/pages', { title: `پرفروش‌ها ${tag}`, slug: `bestsellers-${tag}`, template: null });
    const pageId = Number(made1.body.data?.id);
    pageIds.push(pageId);
    const row = (over: Body = {}) => ({ kind: 'products', background: 'white', title: 'پرفروش‌های ماه', source: 'bestsellers', itemIds: [], collection: '', days: 30, badge: 'پرفروش', ...over });
    const draft = (sections: unknown[], version: number) => ({ title: `پرفروش‌ها ${tag}`, slug: `bestsellers-${tag}`, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections, version });
    let version = Number(made1.body.data?.version ?? 1);
    const publish = async (sections: unknown[]) => {
      const saved = await erp.put(`/api/storefront/pages/${pageId}`, draft(sections, version));
      if (saved.status !== 200) throw new Error(`saving the page: ${saved.status} ${JSON.stringify(saved.body)}`);
      const published = await erp.post(`/api/storefront/pages/${pageId}/publish`, { version: saved.body.data?.version });
      if (published.status !== 200) throw new Error(`publishing the page: ${published.status} ${JSON.stringify(published.body)}`);
      version = Number(published.body.data?.version);
    };
    const ours = (products: Body[]) => products.map(p => Object.entries(made).find(([, m]) => m.slug === p.slug)?.[0]).filter(Boolean).join('');

    // 1) what is refused, and a row saved before the piece keeps its shape
    for (const [what, section, code] of [
      ['a range nobody offers', row({ days: 45 }), 'STOREFRONT_PAGE_FIELD_INVALID'],
      ['a range as text', row({ days: '30' }), 'STOREFRONT_PAGE_FIELD_INVALID'],
      ['a label past its length', row({ badge: 'پ'.repeat(21) }), 'STOREFRONT_PAGE_FIELD_TOO_LONG'],
      ['a source nobody made', row({ source: 'trending' }), 'STOREFRONT_PAGE_FIELD_INVALID'],
    ] as const) {
      const res = await erp.put(`/api/storefront/pages/${pageId}`, draft([section], version));
      if (res.status !== 422 || res.body.code !== code) wrong.push(`${what}: ${res.status} ${res.body.code}`);
    }
    const old = { kind: 'products', background: 'white', title: 'برگزیده', source: 'items', itemIds: [made.A.id], collection: '' };
    const oldSaved = await erp.put(`/api/storefront/pages/${pageId}`, draft([old], version));
    version = Number(oldSaved.body.data?.version ?? version);
    const oldBack = ((await erp.get(`/api/storefront/pages/${pageId}`)).body.data?.draft?.sections ?? [])[0];
    const sorted = (value: unknown) => JSON.stringify(Object.entries((value ?? {}) as Body).sort(([a], [b]) => a.localeCompare(b)));
    if (oldSaved.status !== 200 || sorted(oldBack) !== sorted(old)) wrong.push(`a row saved before the piece: ${oldSaved.status} ${JSON.stringify(oldBack)}`);

    // 2) the last 30 days: A, C, B by their net sales, then the shop's order (E before D); never F or G
    await publish([row()]);
    const answer = await site(`/pages/bestsellers-${tag}`);
    const part = ((answer.body.data?.sections ?? []) as Body[]).find(s => s.kind === 'products') as Body & { products?: Body[] } | undefined;
    const order30 = ours(part?.products ?? []);
    if (answer.status !== 200 || !order30.startsWith('ACB') || order30.replace(/[^DE]/g, '') !== 'ED' || /[FG]/.test(order30)) wrong.push(`the last 30 days: ${answer.status} ${order30}`);
    // only what a visitor sees: the cards in order and the label; no range, no quantity sold, no id
    if (Object.keys(part ?? {}).sort().join(',') !== 'background,badge,collection,kind,products,title' || part?.badge !== 'پرفروش' || part?.collection !== '') wrong.push(`the row's keys: ${JSON.stringify(Object.keys(part ?? {}))}`);
    const cardKeys = new Set((part?.products ?? []).flatMap(p => Object.keys(p)));
    if ([...cardKeys].some(key => /sold|sales|days|qty|itemId|^id$/i.test(key)) || JSON.stringify(part).includes('50000')) wrong.push(`a card carries a sales figure: ${[...cardKeys].join(',')}`);

    // 3) the last 90 days: D first
    await publish([row({ days: 90 })]);
    const order90 = ours((((await site(`/pages/bestsellers-${tag}`)).body.data?.sections ?? []) as Body[]).find(s => s.kind === 'products')?.products as Body[] ?? []);
    if (!order90.startsWith('DACB')) wrong.push(`the last 90 days: ${order90}`);

    // 4) a label left out sends '' (an older copy of the row): the cards are drawn with none
    await publish([row({ badge: undefined, days: undefined })]);
    const plain = (((await site(`/pages/bestsellers-${tag}`)).body.data?.sections ?? []) as Body[]).find(s => s.kind === 'products') as Body & { products?: Body[] } | undefined;
    if (plain?.badge !== '' || !ours(plain?.products ?? []).startsWith('ACB')) wrong.push(`a row with no label or range: ${JSON.stringify(plain?.badge)} ${ours(plain?.products ?? [])}`);

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: ((told: string) => (wrong.length > 0 && told !== wrong.join('; ') ? `${wrong.join('; ')}; ${told}` : told))(err instanceof Error ? err.message : String(err)),
    }));
  } finally {
    if (docIds.length > 0) {
      await orm.delete(documentItems).where(inArray(documentItems.documentId, docIds)).catch(() => undefined);
      await orm.delete(documents).where(inArray(documents.id, docIds)).catch(() => undefined);
    }
    if (pageIds.length > 0) await orm.delete(storefrontPages).where(inArray(storefrontPages.id, pageIds)).catch(() => undefined);
    if (itemIds.length > 0) {
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
    for (const saved of savedSettings) await orm.insert(appSettings).values(saved).onConflictDoUpdate({ target: appSettings.key, set: { value: saved.value } }).catch(() => undefined);
    if (savedStrategies[0]) await orm.update(appSettings).set({ value: savedStrategies[0].value }).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    invalidateSettingsCache();
  }
  return results;
}
