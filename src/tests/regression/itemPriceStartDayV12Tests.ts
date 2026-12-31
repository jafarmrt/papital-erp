import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { activityLogs, itemPrices, items } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { serverTimestampToUtcIso } from '../../lib/serverTimestamp.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { getStrategyCanonicalKey } from '../../utils.js';
import { priceInForce, type PriceHistoryRow, type SalePriceOption } from '../../lib/items/priceTimeline.js';
import { pricesInForce } from '../../services/items/itemPriceTimeline.js';
import { pricesOf } from '../../services/storefront/storefrontItemData.js';
import { importItemFile } from '../fixtures/itemImport.js';

type ShouldRun = (id: string, ...extra: string[]) => boolean;

const LIST = 'عمده';

/** v12 (request 25): a sale price with a start day (docs/rules/items-pricing.md «Sale Price by Its Start Day») */
export async function runItemPriceStartDayV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const cases: Array<[string, string, string[], (ctx: Ctx) => Promise<string>]> = [
    ['reg_price_start_day_v12',
      'v12 request 25: a past price joins the history and leaves the current one, a future price waits for its day on every reader, the last price of one day wins, a removal and a save with no day work as before',
      ['item', 'price', 'v12'], startDayCase],
    ['reg_price_of_document_day_v12',
      'v12 request 25: the invoice form is offered the price of the day of the document, and today\'s price, marked, when the list had none then',
      ['item', 'price', 'invoice', 'v12'], documentDayCase],
    ['reg_price_start_correction_v12',
      'v12 request 25: a start day is corrected and a price withdrawn from the history; both stay in the history and in the audit log; a taken day and a closed row are refused (409)',
      ['item', 'price', 'v12'], correctionCase],
    ['reg_price_start_excel_v12',
      'v12 request 25: the start day column of the item Excel file dates the prices of its row, blank is today, a bad day refuses the row, an untouched cell of an export takes no day',
      ['item', 'price', 'excel', 'v12'], excelCase],
    ['conc_price_start_day_v12',
      'v12 request 25: concurrent saves and corrections of one price list keep one price per start day',
      ['item', 'price', 'concurrency', 'v12'], concurrencyCase],
    ['reg_price_start_migration_v12',
      'v12 request 25: the migration gives every price its start day, brings replaced prices back to the timeline and changes the current price of no list',
      ['item', 'price', 'migration', 'v12'], migrationCase],
  ];
  for (const [id, name, tags, run] of cases) {
    if (!shouldRun(id, ...tags)) continue;
    const tStart = Date.now();
    const ctx = await makeCtx();
    try {
      const details = await run(ctx);
      if (ctx.wrong.length > 0) throw new Error(ctx.wrong.join(' | '));
      results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart, details }));
    } catch (err) {
      results.push(makeTestCase({
        id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
        error: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      if (ctx.itemIds.length > 0) await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, ctx.itemIds)).catch(() => undefined);
    }
  }
  return results;
}

interface Ctx {
  tag: string;
  itemIds: number[];
  wrong: string[];
  /** records a difference between what was read and what was expected */
  same(what: string, got: unknown, want: unknown): void;
  /** the ISO day so many days from today */
  day(offset: number): string;
  post(url: string, body?: unknown): Promise<request.Response>;
  get(url: string): Promise<request.Response>;
  save(itemId: number, price: number | null, from?: string, reason?: string): Promise<request.Response>;
  history(itemId: number): Promise<PriceHistoryRow[]>;
  /** «amount currency» of the list on a day */
  priceOn(itemId: number, day?: string): Promise<string>;
}

async function makeCtx(): Promise<Ctx> {
  const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
  const app = await getTestApp();
  const admin = await getAdminSession();
  const today = await businessTodayIsoDate();
  const itemIds: number[] = [];
  const wrong: string[] = [];
  const ctx: Ctx = {
    tag: String(100 + Math.floor(Math.random() * 900)),
    itemIds,
    wrong,
    same: (what, got, want) => {
      if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
    },
    day: offset => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10),
    post: async (url, body) => {
      const res = await request(app).post(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send((body ?? {}) as object);
      if (url === '/api/items' && res.status === 200 && typeof res.body?.id === 'number') itemIds.push(res.body.id);
      return res;
    },
    get: url => request(app).get(url).set('Cookie', admin.cookie),
    save: (itemId, price, from, reason) => ctx.post('/api/items/prices/batch-update', {
      updates: [{ itemId, title: LIST, ...(price === null ? { remove: true } : { price }), ...(from ? { effectiveFrom: from } : {}), ...(reason ? { reason } : {}) }],
    }),
    history: async itemId => (await ctx.get(`/api/items/${itemId}/prices/history`)).body as PriceHistoryRow[],
    priceOn: async (itemId, on) => {
      const row = (await pricesInForce(orm, [itemId], on)).find(p => getStrategyCanonicalKey(p.title) === getStrategyCanonicalKey(LIST));
      return row ? `${row.price.toString()} ${row.currency}` : 'none';
    },
  };
  return ctx;
}

async function newItem(ctx: Ctx, suffix: string): Promise<{ id: number; code: string; name: string }> {
  const code = `PS-${ctx.tag}${suffix}`;
  const name = `کالای تاریخ قیمت ${ctx.tag} ${suffix}`;
  const res = await ctx.post('/api/items', { type: 'raw_material', code, name, unit: 'عدد', category: 'سایر اقلام' });
  if (res.status !== 200) throw new Error(`item create answered ${res.status} ${JSON.stringify(res.body)}`);
  return { id: res.body.id as number, code, name };
}

const brief = (rows: PriceHistoryRow[]) => rows.map(h => `${h.effectiveFrom} ${h.price} ${h.status}`);

async function startDayCase(ctx: Ctx): Promise<string> {
  const { same, day } = ctx;
  const { id, code } = await newItem(ctx, '1');

  // a save with no day is today's price
  same('a save with no day', (await ctx.save(id, 3000)).body, { success: true, count: 1, changed: 1, current: 1 });
  same('its history', brief(await ctx.history(id)), [`${day(0)} 3000 current`]);

  // a past price joins the history only
  same('a past price', (await ctx.save(id, 2000, day(-60), 'قیمت دورهٔ پیش')).body, { success: true, count: 1, changed: 1, current: 0 });
  same('today after a past price', await ctx.priceOn(id), '3000 IRR');
  same('the past day', [await ctx.priceOn(id, day(-61)), await ctx.priceOn(id, day(-60)), await ctx.priceOn(id, day(-1))], ['none', '2000 IRR', '2000 IRR']);

  // a future price waits on the pricing page, the invoice, the site and today's answers
  same('a future price', (await ctx.save(id, 5000, isoToJalaliDate(day(30)))).body, { success: true, count: 1, changed: 1, current: 0 });
  same('before and on its day', [await ctx.priceOn(id), await ctx.priceOn(id, day(29)), await ctx.priceOn(id, day(30))], ['3000 IRR', '3000 IRR', '5000 IRR']);
  const page = (await ctx.get(`/api/items/pricing-page?type=raw_material&search=${encodeURIComponent(code)}`)).body;
  same('the pricing page', [page.prices[id]?.map((p: { price: number }) => p.price), page.upcoming[id]?.map((p: { price: number; effectiveFrom: string }) => [p.price, p.effectiveFrom])],
    [[3000], [[5000, day(30)]]]);
  same('the price of the site', (await pricesOf(orm, [id], LIST)).get(id), '3000');
  same('prices/all', ((await ctx.get('/api/items/prices/all')).body[id] as Array<{ price: number }>).map(p => Number(p.price)), [3000]);
  same('the history', brief(await ctx.history(id)), [`${day(30)} 5000 upcoming`, `${day(0)} 3000 current`, `${day(-60)} 2000 past`]);
  same('the reason', (await ctx.history(id))[2].reason, 'قیمت دورهٔ پیش');

  // its day comes (its start day moves to today instead of the clock): current on every reader with nothing done
  await orm.update(itemPrices).set({ effectiveFrom: day(-1) }).where(and(eq(itemPrices.itemId, id), eq(itemPrices.effectiveFrom, day(0))));
  await orm.update(itemPrices).set({ effectiveFrom: day(0) }).where(and(eq(itemPrices.itemId, id), eq(itemPrices.effectiveFrom, day(30))));
  same('the site on the day', [(await pricesOf(orm, [id], LIST)).get(id), await ctx.priceOn(id)], ['5000', '5000 IRR']);

  // two prices of one day: the last recorded one
  await ctx.save(id, 2100, day(-60));
  same('the last of one day', await ctx.priceOn(id, day(-60)), '2100 IRR');
  same('the replaced one', brief(await ctx.history(id)).slice(-2), [`${day(-60)} 2100 past`, `${day(-60)} 2000 replaced`]);

  // the price a day already has writes nothing
  same('the same price again', (await ctx.save(id, 2100, day(-40))).body.changed, 0);

  // a removal: from today the list has no price, the past days keep theirs
  same('a removal', (await ctx.save(id, null)).body, { success: true, count: 1, changed: 1, current: 1 });
  same('after the removal', [await ctx.priceOn(id), await ctx.priceOn(id, day(-1)), (await pricesOf(orm, [id], LIST)).get(id)], ['none', '3000 IRR', undefined]);
  same('a removal again', (await ctx.save(id, null)).body.changed, 0);
  await ctx.save(id, 3500);
  same('a price after the removal', await ctx.priceOn(id), '3500 IRR');

  // an invalid day or a long reason is refused
  same('an invalid day', (await ctx.save(id, 1, '1405/13/01')).status, 400);
  same('a long reason', (await ctx.save(id, 1, undefined, 'ب'.repeat(301))).status, 400);
  const [audit] = await orm.select({ details: activityLogs.details }).from(activityLogs)
    .where(and(eq(activityLogs.entity, 'قیمت کالا'), sql`${activityLogs.details}::text LIKE ${`%"itemId":${id},%`} OR ${activityLogs.details}::text LIKE ${`%"itemId": ${id},%`}`)).orderBy(desc(activityLogs.id)).limit(1);
  if (!JSON.stringify(audit?.details ?? '').includes(day(0))) ctx.wrong.push(`the audit row does not hold the start day: ${JSON.stringify(audit)}`);
  return 'past, current and future prices on every reader; same day, removal and unchanged saves';
}

async function documentDayCase(ctx: Ctx): Promise<string> {
  const { same, day } = ctx;
  const { id } = await newItem(ctx, '2');
  await ctx.save(id, 100, day(-90));
  await ctx.save(id, 200, day(-30));
  await ctx.save(id, 300, day(20));
  const offered = async (on?: string) => ((await ctx.get(`/api/items/${id}/prices${on ? `?date=${encodeURIComponent(on)}` : ''}`)).body as SalePriceOption[])
    .map(p => [p.price, p.effectiveFrom, p.forDay]);
  same('a day of the first price', await offered(day(-45)), [[100, day(-90), true]]);
  same('its last day', await offered(day(-31)), [[100, day(-90), true]]);
  same('the first day of the second', await offered(day(-30)), [[200, day(-30), true]]);
  same('a day typed in the Persian calendar', await offered(isoToJalaliDate(day(-45))), [[100, day(-90), true]]);
  same('no day', await offered(), [[200, day(-30), true]]);
  same('a future document', await offered(day(25)), [[300, day(20), true]]);
  same('before the first price', await offered(day(-91)), [[200, day(-30), false]]);
  same('an invalid day', (await ctx.get(`/api/items/${id}/prices?date=abc`)).status, 400);
  return 'the price of the day of the document; today\'s price is marked when that day has none';
}

async function correctionCase(ctx: Ctx): Promise<string> {
  const { same, day } = ctx;
  const { id } = await newItem(ctx, '3');
  await ctx.save(id, 100, day(-50));
  await ctx.save(id, 200, day(-10), 'افزایش بها');
  const row = async (price: number) => (await ctx.history(id)).find(h => Number(h.price) === price && ['current', 'past', 'upcoming'].includes(h.status))?.id ?? 0;
  const correct = async (price: number, effectiveFrom: string) => ctx.post(`/api/items/${id}/prices/${await row(price)}/start-day`, { effectiveFrom });

  const old = await row(200);
  same('a correction', (await correct(200, day(-20))).body, { success: true, changed: true, currentChanged: false });
  same('after it', [await ctx.priceOn(id, day(-15)), await ctx.priceOn(id, day(-21))], ['200 IRR', '100 IRR']);
  const history = await ctx.history(id);
  same('the history keeps the old day', brief(history), [`${day(-10)} 200 corrected`, `${day(-20)} 200 current`, `${day(-50)} 100 past`]);
  same('the reason goes along', history[1].reason, 'افزایش بها');
  same('the same day again', (await correct(200, day(-20))).body, { success: true, changed: false, currentChanged: false });
  same('a taken day', [(await correct(200, day(-50))).status, (await correct(200, day(-50))).body.code], [409, 'PRICE_START_TAKEN']);
  same('a corrected row', (await ctx.post(`/api/items/${id}/prices/${old}/start-day`, { effectiveFrom: day(-5) })).status, 409);
  same('no day', (await ctx.post(`/api/items/${id}/prices/${await row(200)}/start-day`, {})).status, 400);
  same('a price of another item', (await ctx.post(`/api/items/${(await newItem(ctx, '4')).id}/prices/${await row(200)}/withdraw`)).status, 404);

  // moved to a coming day it is no longer today's price
  same('to a coming day', (await correct(200, day(15))).body.currentChanged, true);
  same('today', await ctx.priceOn(id), '100 IRR');
  same('withdrawing the coming one', (await ctx.post(`/api/items/${id}/prices/${await row(200)}/withdraw`)).body, { success: true, currentChanged: false });
  same('its day', await ctx.priceOn(id, day(16)), '100 IRR');
  same('withdrawing the current one', (await ctx.post(`/api/items/${id}/prices/${await row(100)}/withdraw`)).body, { success: true, currentChanged: true });
  same('nothing left', await ctx.priceOn(id), 'none');
  same('all in the history', (await ctx.history(id)).map(h => h.status).sort(), ['corrected', 'corrected', 'withdrawn', 'withdrawn']);
  const audits = await orm.select({ description: activityLogs.description }).from(activityLogs)
    .where(and(eq(activityLogs.entity, 'قیمت کالا'), eq(activityLogs.entityId, String(id))));
  same('the audit rows', [audits.filter(a => a.description?.startsWith('اصلاح تاریخ شروع')).length, audits.filter(a => a.description?.startsWith('برداشتن قیمت')).length], [2, 2]);
  return 'start days corrected, prices withdrawn, both kept in the history with their audit rows';
}

async function excelCase(ctx: Ctx): Promise<string> {
  const { same, day } = ctx;
  const item = await newItem(ctx, '5');
  await ctx.save(item.id, 1000, day(-5));
  const base = { 'کد کالا': item.code, 'نام محصول': item.name };
  const past = await importItemFile(ctx.post, { rows: [{ ...base, [`قیمت ${LIST}`]: 800, 'از تاریخ': isoToJalaliDate(day(-40)) }] });
  same('a past day', [past.body.pricesCount, past.body.errors, await ctx.priceOn(item.id), await ctx.priceOn(item.id, day(-40))], [1, [], '1000 IRR', '800 IRR']);
  const [audit] = await orm.select({ details: activityLogs.details }).from(activityLogs)
    .where(and(eq(activityLogs.entity, 'کالا'), eq(activityLogs.entityId, String(item.id)))).orderBy(desc(activityLogs.id)).limit(1);
  if (!JSON.stringify(audit?.details ?? '').includes('800 IRR')) ctx.wrong.push(`the audit row of the item does not hold the dated price: ${JSON.stringify(audit)}`);

  // a cell Excel keeps as a date is a serial number
  const serial = Math.round(Date.parse(`${day(12)}T00:00:00Z`) / 86_400_000) + 25569;
  await importItemFile(ctx.post, { rows: [{ ...base, [`قیمت ${LIST}`]: 1500, 'از تاریخ': serial }] });
  same('a future day as an Excel date', [await ctx.priceOn(item.id), await ctx.priceOn(item.id, day(12))], ['1000 IRR', '1500 IRR']);

  const bad = await importItemFile(ctx.post, { rows: [{ ...base, [`قیمت ${LIST}`]: 900, 'از تاریخ': 'مهر' }] });
  same('a bad day', [bad.body.pricesCount, String(bad.body.errors?.[0]?.message).includes('این ردیف ثبت نشد')], [0, true]);

  const preview = await ctx.post('/api/items/unified-import/preview', { rows: [{ ...base, [`قیمت ${LIST}`]: 700, 'از تاریخ': isoToJalaliDate(day(-20)) }] });
  same('the preview', preview.body.rows[0].changes.map((c: { label: string; from: { value: string }; to: { value: string } }) => [c.label.includes(' از '), c.from?.value, c.to.value]), [[true, '800', '700']]);

  // the export read back: the untouched price takes no day, a changed one does
  const exported = await ctx.get('/api/items/unified-export?type=raw_material');
  const row = ((exported.body.rows ?? exported.body.data ?? exported.body) as Array<Record<string, unknown>>).find(r => r['کد کالا'] === item.code);
  if (!row) throw new Error(`the export has no row for the item: ${JSON.stringify(Object.keys(exported.body))}`);
  same('the export holds the current price', Number(row[`قیمت ${LIST}`]), 1000);
  const untouched = await ctx.post('/api/items/unified-import/preview', { rows: [{ ...row, 'از تاریخ': isoToJalaliDate(day(-30)) }] });
  same('an untouched export with a day', [untouched.body.rows[0].changes, untouched.body.rows[0].notes.length], [[], 1]);
  const touched = await ctx.post('/api/items/unified-import/preview', { rows: [{ ...row, [`قیمت ${LIST}`]: 950, 'از تاریخ': isoToJalaliDate(day(-30)) }] });
  same('a changed cell with a day', touched.body.rows[0].changes.length, 1);

  // stale: today's price changed after the export, and the dated cell would change it again
  await ctx.save(item.id, 1100, day(-2));
  const refused = await ctx.post('/api/items/unified-import/preview', { rows: [{ ...row, [`قیمت ${LIST}`]: 950, 'از تاریخ': isoToJalaliDate(day(-1)) }] });
  same('a stale file with a day that sets today', refused.body.rows[0].action, 'refused');
  const older = await ctx.post('/api/items/unified-import/preview', { rows: [{ ...row, [`قیمت ${LIST}`]: 950, 'از تاریخ': isoToJalaliDate(day(-30)) }] });
  same('a stale file with an older day', older.body.rows[0].action, 'update');

  // a new item takes its price from the day of its row
  const code = `PS-${Number(ctx.tag) + 6}`.slice(0, 6);
  const fresh = await importItemFile(ctx.post, { rows: [{ 'کد کالا': code, 'نام محصول': `کالای تازهٔ تاریخ‌دار ${ctx.tag}`, 'نوع کالا': 'مواد اولیه', [`قیمت ${LIST}`]: 60, 'از تاریخ': isoToJalaliDate(day(-3)) }], typeFilter: 'raw_material' });
  const [created] = await orm.select({ id: items.id }).from(items).where(eq(items.code, code));
  if (created) ctx.itemIds.push(created.id);
  same('a new item', created === undefined ? fresh.body : [await ctx.priceOn(created.id, day(-4)), await ctx.priceOn(created.id, day(-3))], ['none', '60 IRR']);
  return 'dated, undated, invalid and untouched price cells';
}

async function concurrencyCase(ctx: Ctx): Promise<string> {
  const { same, day } = ctx;
  const { id } = await newItem(ctx, '7');
  const saves = await Promise.all([1, 2, 3, 4, 5, 6].map(n => ctx.save(id, n * 10, day(n % 2 === 0 ? -7 : 7))));
  same('the saves', saves.map(r => r.status), Array(6).fill(200));
  const live = async () => (await ctx.history(id)).filter(h => ['current', 'past', 'upcoming'].includes(h.status));
  same('one price per day', (await live()).map(h => h.effectiveFrom), [day(7), day(-7)]);
  // two corrections of one row and a correction to the day of a price saved meanwhile
  const [, current] = await live();
  const answers = await Promise.all([
    ctx.post(`/api/items/${id}/prices/${current.id}/start-day`, { effectiveFrom: day(-20) }),
    ctx.post(`/api/items/${id}/prices/${current.id}/start-day`, { effectiveFrom: day(-21) }),
    ctx.save(id, 99, day(-20)),
  ]);
  same('one correction goes through', answers.slice(0, 2).filter(r => r.status === 200).length <= 1 && answers[2].status === 200, true);
  const days = (await live()).map(h => h.effectiveFrom);
  same('still one price per day', new Set(days).size, days.length);
  return 'one price per start day under concurrent saves and corrections';
}

/** A price row of before the migration: recorded and last changed on days of 2025, just after midnight in Tehran (the day before in UTC) */
interface OldPrice { id: number; item: number; title: string; price: number; created: string; updated?: string; deleted?: 1 }

const ORPHAN = 999_999_999;
const OLD_PRICES: OldPrice[] = [
  // 1: three prices one after another, one replaced on its own day
  { id: 1, item: 1, title: 'عمده', price: 10, created: '2025-02-01', updated: '2025-03-01', deleted: 1 },
  { id: 2, item: 1, title: 'قیمت - عمده', price: 11, created: '2025-03-01', updated: '2025-03-01', deleted: 1 },
  { id: 3, item: 1, title: 'عمده', price: 12, created: '2025-03-01', updated: '2025-05-01', deleted: 1 },
  { id: 4, item: 1, title: 'عمده', price: 13, created: '2025-05-01' },
  // 2: a price removed, a gap, then another one
  { id: 5, item: 2, title: 'عمده', price: 20, created: '2025-02-01', updated: '2025-04-01', deleted: 1 },
  { id: 6, item: 2, title: 'عمده', price: 21, created: '2025-06-01' },
  // 3: removed for good; a price removed on its own day
  { id: 7, item: 3, title: 'عمده', price: 30, created: '2025-02-01', updated: '2025-04-01', deleted: 1 },
  { id: 8, item: 3, title: 'مشتري‌ها', price: 31, created: '2025-02-01', updated: '2025-02-01', deleted: 1 },
  // 4: two live rows (a duplicate of an old version), and one recorded after the current price and deleted
  { id: 9, item: 4, title: 'عمده', price: 40, created: '2025-05-01' },
  { id: 10, item: 4, title: 'عمده', price: 41, created: '2025-04-01' },
  // 5: one list spelled with other spaces
  { id: 12, item: 5, title: '\u00a0قیمت فروش\u00a0عمده', price: 50, created: '2025-02-01', updated: '2025-03-01', deleted: 1 },
  { id: 13, item: 5, title: '\tقیمت - فروش عمده\ufeff', price: 51, created: '2025-03-01' },
  // 6: an item that is not in the table of items any more
  { id: 14, item: ORPHAN, title: 'عمده', price: 60, created: '2025-02-01', updated: '2025-04-01', deleted: 1 },
  { id: 11, item: 4, title: 'عمده', price: 42, created: '2025-07-01', updated: '2025-08-01', deleted: 1 },
];

async function migrationCase(ctx: Ctx): Promise<string> {
  const { same } = ctx;
  const file = fs.readdirSync('drizzle').find(f => f.endsWith('_item_price_start_day.sql'));
  if (!file) throw new Error('the migration file was not found');
  const statements = fs.readFileSync(path.resolve('drizzle', file), 'utf8').split('--> statement-breakpoint');
  const undo = new Error('undo');
  await orm.transaction(async (tx) => {
    await seedOldPrices(tx);
    for (const statement of statements) await tx.execute(sql.raw(statement));
    const rows = await tx.select().from(itemPrices).orderBy(itemPrices.id);
    const show = (item: number) => rows.filter(r => r.itemId === item)
      .map(r => [r.isRemoval ? 'removal' : r.price.toNumber(), r.effectiveFrom, r.isDeleted, r.closedAs].join(' '));
    same('a chain of prices', show(1), ['10 2025-02-01 0 ', '11 2025-03-01 1 replaced', '12 2025-03-01 0 ', '13 2025-05-01 0 ']);
    same('a removal and a gap', show(2), ['20 2025-02-01 0 ', '21 2025-06-01 0 ', 'removal 2025-04-01 0 ']);
    same('a removal for good', show(3), ['30 2025-02-01 0 ', '31 2025-02-01 1 ', 'removal 2025-04-01 0 ']);
    same('two live rows', show(4), ['40 2025-04-01 0 ', '41 2025-04-01 0 ', '42 2025-07-01 1 ']);
    same('one list spelled with other spaces', show(5), ['50 2025-02-01 0 ', '51 2025-03-01 0 ']);
    same('a price of a missing item', show(ORPHAN), ['60 2025-02-01 0 ']);
    const on = (item: number, day: string) => priceInForce(rows.filter(r => r.itemId === item && r.isDeleted === 0), day)?.price.toNumber() ?? null;
    same('today\'s prices', [1, 2, 3, 4, 5].map(item => on(item, '2026-01-01')), [13, 21, null, 41, 51]);
    same('prices of past days', [on(1, '2025-01-31'), on(1, '2025-02-28'), on(1, '2025-04-30'), on(2, '2025-03-31'), on(2, '2025-05-01'), on(3, '2025-04-01')], [null, 10, 12, 20, null, null]);
    same('updated_at is kept', updatedMs(rows[0].updatedAt), Date.parse('2025-03-01T00:45:00+03:30'));
    // a row written with no day after the migration starts today, and its trigger is on again
    await tx.execute(sql`INSERT INTO item_prices (item_id, title, price, currency) VALUES (9, 'x', 1, 'IRR')`);
    const [last] = await tx.select().from(itemPrices).where(eq(itemPrices.itemId, 9));
    same('the default day', last.effectiveFrom, ctx.day(0));
    await tx.execute(sql`UPDATE item_prices SET price = 2 WHERE id = 1`);
    const [touched] = await tx.select({ updatedAt: itemPrices.updatedAt }).from(itemPrices).where(eq(itemPrices.id, 1));
    if (updatedMs(touched.updatedAt) === Date.parse('2025-03-01T00:45:00+03:30')) ctx.wrong.push('the updated_at trigger stayed off');
    throw undo;
  }).catch((err: unknown) => {
    if (err !== undo) throw err;
  });
  return 'chains, gaps, removals, duplicates and same-day replacements read as they were; no current price changed';
}

const updatedMs = (value: string | null) => Date.parse(String(serverTimestampToUtcIso(value)));

/** `item_prices` as the baseline has it, in a schema of its own that the transaction rolls back */
async function seedOldPrices(tx: DbExecutor): Promise<void> {
  const schema = 'price_start_migration_probe';
  const [{ path: current }] = (await tx.execute(sql`SELECT current_setting('search_path') AS path`)).rows as Array<{ path: string }>;
  await tx.execute(sql.raw(`CREATE SCHEMA ${schema}`));
  await tx.execute(sql.raw(`SET LOCAL search_path TO ${schema}, ${current}`));
  const baseline = fs.readFileSync(path.resolve('drizzle/0000_v11_baseline.sql'), 'utf8');
  const table = /CREATE TABLE item_prices \([\s\S]*?\n\);/.exec(baseline)?.[0];
  if (!table) throw new Error('the baseline has no item_prices');
  await tx.execute(sql.raw(table));
  // the migration only joins the ids; the items of the test database itself are not known here
  await tx.execute(sql.raw('CREATE TABLE items AS SELECT id FROM generate_series(1, 9) id'));
  await tx.execute(sql.raw('ALTER TABLE item_prices ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (START WITH 100)'));
  await tx.execute(sql.raw('ALTER TABLE item_prices ALTER COLUMN created_at TYPE timestamptz, ALTER COLUMN updated_at TYPE timestamptz'));
  await tx.execute(sql.raw('CREATE TRIGGER trg_item_prices_updated_at BEFORE UPDATE ON item_prices FOR EACH ROW EXECUTE FUNCTION set_updated_at()'));
  for (const p of OLD_PRICES) {
    await tx.execute(sql`INSERT INTO item_prices (id, item_id, title, price, currency, created_at, updated_at, is_deleted)
      VALUES (${p.id}, ${p.item}, ${p.title}, ${p.price}, 'IRR', ${`${p.created} 00:30+03:30`}, ${`${p.updated ?? p.created} 00:45+03:30`}, ${p.deleted ?? 0})`);
  }
}
