import request from 'supertest';
import { and, asc, eq, inArray, like, sql } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import {
  accounts, activityLogs, appSettings, bankAccounts, itemPrices, items, itemWarehouseStocks, storefrontBuyerAccounts, storefrontBuyerSessions,
  storefrontProducts, storefrontSmsMessages, storefrontStockAlerts, warehouses,
} from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { phoneMatchKey } from '../../lib/search/phoneMatchKey.js';
import { STOCK_ALERTS_WAITING_MAX, STOCK_ALERT_SMS_PER_DAY, STOCK_ALERT_SMS_PER_PHONE_DAY } from '../../lib/storefront/storefrontStockAlertContracts.js';
import { EMAIL_TEST_SMTP_ENV } from '../../services/storefront/storefrontEmailClient.js';
import { forgetOnSale } from '../../services/storefront/storefrontOnSaleCache.js';
import { spentSince } from '../../services/storefront/storefrontSmsBudget.js';
import { cancelWaitingAlertsOf } from '../../services/storefront/storefrontStockAlertAccounts.js';
import { checkStockAlertsOnce, sendDueStockEmailsOnce } from '../../services/storefront/storefrontStockAlertWorker.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { decodeMail, fakeMailServer } from './storefrontEmailAccountsV12Tests.js';
import { fakeSmsServer } from './storefrontEmailTestServers.js';
import { sendDueMessagesOnce } from '../../services/storefront/storefrontSms.service.js';

/**
 * v12 phase 12d (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.5): «موجود شد خبرم کن» on real Express routes and PostgreSQL,
 * against a fake mail server on this machine:
 *
 * - While «خبر موجود شدن روی سایت باشد» is off (the default) every route is 404 and the check does nothing; the switch
 *   takes its target state with one audit row, and the site's settings say it. A guest is 401.
 * - An account no message can reach (no proven phone with the texts on, no email with the site's email on) is refused
 *   (409). Signed in, an account asks for a product on the site that is out of stock (twice is still once), not one in
 *   stock (409), off the site (404) or a malformed address (400), up to its cap (409); it cancels its own only. Answers
 *   carry no phone or email.
 * - The check: nothing while the product is out; once it is back, a proven phone gets one queued text of the kind
 *   `stock_back` with the item's code only, and an email account one email naming the product and its page. A phone at
 *   its day's cap waits; these texts never count against the order texts of a phone. An old request expires.
 * - The ERP section counts the waiting per product and lists the messages with the phone and email hidden in part.
 *   Nothing is open while the site takes no orders.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

const PASSWORD = 'رمز-آزمون-1405';
const PRICE = '7000000';
const SMS_KEY = 'TestSmsKey0123456789abcdefXYZ';

export async function runStorefrontStockAlertsV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_stock_alerts_v12_p12d';
  if (!shouldRun(id, 'v12', 'phase12', 'storefront', 'stock-alerts', 'sms', 'email', 'customers')) return results;

  const name = 'v12 phase 12d: the back-in-stock alerts are 404 until its switch is on; an account asks only for a product out of stock on the site, by a way it proved; the check sends one text or email when it is back, within its caps';
  const tStart = Date.now();
  const itemIds: number[] = [];
  const phoneKeys: string[] = [];
  let bankId: number | null = null;
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  const savedEmailEnv = process.env[EMAIL_TEST_SMTP_ENV];
  const mail = await fakeMailServer();
  const savedSmsBase = process.env.ERP_SMS_TEST_API_BASE;
  const sms = await fakeSmsServer();
  process.env.ERP_SMS_TEST_API_BASE = sms.base;
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
    const { createTestItem, seedFixtureItemStocks } = await import('../fixtures/factories.js');
    const app = await getTestApp();
    const admin: Session = await getAdminSession();
    const erp = {
      get: (url: string) => request(app).get(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
    };
    const tag = String(Date.now()).slice(-7);
    const wrong: string[] = [];
    const [phoneA, phoneB] = ['0917', '0918'].map(p => `${p}${tag}`);
    phoneKeys.push(...[phoneA, phoneB].map(p => phoneMatchKey(p)));
    const mailB = `buyer.alert.${tag}@papital-test.example`;
    const fillerPhone = `0919${tag}`;
    phoneKeys.push(phoneMatchKey(fillerPhone));

    // the shop: a retail list, two products out of stock and one in stock on the site, one off it; the switch off
    const retailList = `تکی خبر موجودی ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = 'titles' in current ? current.titles : [];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify([...strategies, retailList]) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify([...strategies, retailList]) } });
    await orm.delete(appSettings).where(eq(appSettings.key, 'sf_stock_alerts_enabled'));
    invalidateSettingsCache();
    const [warehouse] = await orm.select({ code: warehouses.code }).from(warehouses).where(eq(warehouses.isActive, 1)).orderBy(asc(warehouses.id)).limit(1);
    const ring = await createTestItem({ name: `انگشتر خبر ${tag}`, code: `SFA-A-${tag}`, stocks: { '': 0 } });
    const band = await createTestItem({ name: `دستبند خبر ${tag}`, code: `SFA-B-${tag}`, stocks: { '': 0 } });
    const gem = await createTestItem({ name: `نگین موجود ${tag}`, code: `SFA-C-${tag}`, stocks: { '': 3 } });
    const hidden = await createTestItem({ name: `گوشوارهٔ پنهان ${tag}`, code: `SFA-D-${tag}`, stocks: { '': 0 } });
    itemIds.push(ring.id, band.id, gem.id, hidden.id);
    await orm.insert(itemPrices).values([ring, band, gem, hidden].map(item => ({ itemId: item.id, title: retailList, price: money(PRICE), currency: 'IRR' })));
    const [ledger] = await orm.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.code, '1001'), eq(accounts.isDeleted, 0)));
    const [bank] = await orm.insert(bankAccounts).values({
      code: `ERP-TEST-SFA-${tag}`, title: 'ERP-TEST-MARKER حساب خبر موجودی سایت', type: 'bank', currency: 'IRR',
      accountId: ledger?.id ?? null, initialBalance: money(0), currentBalance: money(0),
    }).returning({ id: bankAccounts.id });
    bankId = bank.id;
    const shop = (ordersEnabled: boolean, version: number) => erp.put('/api/storefront/settings', {
      cardNumber: '6037991234567893', cardHolder: 'گالری پاپیتال', bankName: 'ملت', iban: 'IR050170000000123456789012', freeShippingThreshold: '', reservationHours: 24, retailPriceList: retailList,
      wholesalePriceList: '', lowStockThreshold: 0, stockDisplay: 'status', warehouseCode: warehouse.code, whatsappNumber: '', whatsappEnabled: false,
      enabled: true, ordersEnabled, treasuryAccountId: bank.id, openOrdersPerPhone: 20, version,
    });
    const saved = await shop(true, Number((await erp.get('/api/storefront/settings')).body.data.version));
    if (saved.status !== 200) throw new Error(`save settings: ${saved.status} ${JSON.stringify(saved.body)}`);
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    const [slugRing, slugBand, slugGem, slugHidden] = ['ring', 'band', 'gem', 'hidden'].map(s => `alert-${s}-${tag}`);
    for (const [itemId, slug, published] of [[ring.id, slugRing, true], [band.id, slugBand, true], [gem.id, slugGem, true], [hidden.id, slugHidden, false]] as const) {
      const pub = await erp.put(`/api/storefront/products/${itemId}`, { published, slug, seoTitle: '', seoDescription: '', sortOrder: 0, version: 0 });
      if (pub.status !== 200) throw new Error(`publish ${slug}: ${pub.status} ${JSON.stringify(pub.body)}`);
    }
    forgetOnSale();
    let ipCount = 10;
    const site = (session = '') => {
      const ip = `10.43.0.${ipCount++}`;
      const call = (r: request.Test) => r.set('Authorization', `Bearer ${apiKey}`).set('X-Storefront-Client-IP', ip).set('X-Buyer-Session', session);
      return {
        get: (url: string) => call(request(app).get(url)),
        post: (url: string, body: Body = {}) => call(request(app).post(url)).send(body),
        del: (url: string) => call(request(app).delete(url)),
      };
    };
    const register = async (phone: string) => {
      const made = await site().post('/api/storefront/v1/auth/register', { name: `حساب خبر ${tag}`, phone, password: PASSWORD });
      const token = String(made.body.data?.sessionToken ?? '');
      if (made.status !== 201 || !token) throw new Error(`register ${phone}: ${made.status} ${JSON.stringify(made.body)}`);
      return token;
    };
    const tokenA = await register(phoneA);
    const tokenB = await register(phoneB);
    const [accountA] = await orm.select({ id: storefrontBuyerAccounts.id }).from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.phoneKey, phoneMatchKey(phoneA)));
    const [accountB] = await orm.select({ id: storefrontBuyerAccounts.id }).from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.phoneKey, phoneMatchKey(phoneB)));
    const S = '/api/storefront/v1/account/stock-alerts';
    const alertsOf = (accountId: number) => orm.select().from(storefrontStockAlerts).where(eq(storefrontStockAlerts.accountId, accountId)).orderBy(asc(storefrontStockAlerts.id));
    // an item of no stock has no stock row: its rows are written again
    const restock = async (itemId: number, qty: number) => {
      await orm.delete(itemWarehouseStocks).where(eq(itemWarehouseStocks.itemId, itemId));
      await seedFixtureItemStocks(itemId, { '': qty });
    };

    // 1) the switch off: every route is 404, the check does nothing, the settings say it is off
    for (const [what, res] of [
      ['list', await site(tokenA).get(S)], ['waiting', await site(tokenA).get(`${S}/waiting`)], ['ask', await site(tokenA).post(`${S}/${slugRing}`)],
      ['cancel', await site(tokenA).del(`${S}/${slugRing}`)], ['guest', await site().get(S)],
    ] as const) {
      if (res.status !== 404) wrong.push(`${what} while off: ${res.status}`);
    }
    if ((await site().get('/api/storefront/v1/settings')).body.data?.stockAlerts !== false) wrong.push('the settings did not say the alerts are off');

    // 2) the switch on (twice: one audit row); a guest is 401
    const switchRows = async () => (await orm.select({ n: sql<number>`count(*)::int` }).from(activityLogs)
      .where(and(eq(activityLogs.entity, 'فروشگاه سایت'), eq(activityLogs.entityId, 'stock-alerts'))))[0].n;
    const before = await switchRows();
    for (let i = 0; i < 2; i++) {
      const on = await erp.put('/api/storefront/stock-alerts/site', { enabled: true });
      if (on.status !== 200 || on.body.data?.enabled !== true) wrong.push(`the switch on: ${on.status} ${JSON.stringify(on.body)}`);
    }
    if (await switchRows() - before !== 1) wrong.push(`the switch's audit rows: ${await switchRows() - before}`);
    if ((await site().get('/api/storefront/v1/settings')).body.data?.stockAlerts !== true) wrong.push('the settings did not say the alerts are on');
    if ((await site().get(S)).status !== 401) wrong.push('a guest read a list');

    // 3) no way to reach the account (texts and email off): refused, and the list says so
    const noWay = await site(tokenA).post(`${S}/${slugRing}`);
    if (noWay.status !== 409 || noWay.body.code !== 'STOREFRONT_STOCK_ALERT_NO_CHANNEL') wrong.push(`asked with no way: ${noWay.status} ${noWay.body.code}`);
    if ((await site(tokenA).get(S)).body.data?.channel !== '') wrong.push('the list named a way while there was none');

    // 4) texts on with the template «موجود شدن کالا»; A proves its phone (B does not, and gets an email instead)
    const smsView = (await erp.get('/api/storefront/sms/settings')).body.data;
    const smsOn = await erp.put('/api/storefront/sms/settings', {
      provider: 'smsir', apiKey: SMS_KEY, clearApiKey: false, hourlyCap: 200, enabled: true, templates: { stock_back: '555' }, version: smsView.version,
    });
    if (smsOn.status !== 200) throw new Error(`sms on: ${smsOn.status} ${JSON.stringify(smsOn.body)}`);
    if ((await site(tokenA).get(S)).body.data?.channel !== '') wrong.push('an unproven phone was a way');
    await orm.update(storefrontBuyerAccounts).set({ phoneVerifiedAt: sql`now()` }).where(eq(storefrontBuyerAccounts.id, accountA.id));
    for (let i = 0; i < 2; i++) {
      const asked = await site(tokenA).post(`${S}/${slugRing}`);
      if (asked.status !== 200 || JSON.stringify(asked.body.data) !== JSON.stringify({ slugs: [slugRing], channel: 'sms' })) wrong.push(`ask ${i + 1}: ${asked.status} ${JSON.stringify(asked.body)}`);
    }
    if ((await alertsOf(accountA.id)).length !== 1) wrong.push('asking twice made two requests');
    const inStock = await site(tokenA).post(`${S}/${slugGem}`);
    if (inStock.status !== 409 || inStock.body.code !== 'STOREFRONT_STOCK_ALERT_IN_STOCK') wrong.push(`asked for one in stock: ${inStock.status} ${inStock.body.code}`);
    const offSite = await site(tokenA).post(`${S}/${slugHidden}`);
    if (offSite.status !== 404) wrong.push(`asked for one off the site: ${offSite.status}`);
    const malformed = await site(tokenA).post(`${S}/${encodeURIComponent('a b')}`);
    if (malformed.status !== 400) wrong.push(`a malformed address: ${malformed.status}`);
    const stranger = await site(tokenA).post(`${S}/${slugBand}`).send({ phone: phoneB });
    if (stranger.status !== 400) wrong.push(`a request carrying a phone: ${stranger.status}`);

    // 5) the site's email on; B (its email proven, its phone not) asks by email; nobody's answer names a phone or email
    process.env[EMAIL_TEST_SMTP_ENV] = `127.0.0.1:${mail.port}`;
    const emailView = (await erp.get('/api/storefront/email/settings')).body.data;
    const emailOn = await erp.put('/api/storefront/email/settings', {
      enabled: true, host: '127.0.0.1', port: mail.port, security: 'none', username: '', password: '', clearPassword: true,
      fromAddress: `shop.${tag}@papital-test.example`, fromName: 'پاپیتال', version: emailView.version,
    });
    if (emailOn.status !== 200 || emailOn.body.data?.ready !== true) throw new Error(`email settings: ${emailOn.status} ${JSON.stringify(emailOn.body)}`);
    await orm.update(storefrontBuyerAccounts).set({ email: mailB, emailKey: mailB, emailVerifiedAt: sql`now()` }).where(eq(storefrontBuyerAccounts.id, accountB.id));
    const askedB = await site(tokenB).post(`${S}/${slugRing}`);
    if (askedB.status !== 200 || askedB.body.data?.channel !== 'email') wrong.push(`B asked: ${askedB.status} ${JSON.stringify(askedB.body)}`);
    const listB = await site(tokenB).get(S);
    const rowB = listB.body.data?.data?.[0];
    if (listB.status !== 200 || listB.body.data?.data?.length !== 1 || rowB?.slug !== slugRing || rowB?.status !== 'waiting' || listB.body.data?.max !== STOCK_ALERTS_WAITING_MAX) wrong.push(`B's list: ${JSON.stringify(listB.body)}`);
    if (rowB && Object.keys(rowB).sort().join(',') !== 'askedAt,name,onSite,slug,status') wrong.push(`a request's fields: ${Object.keys(rowB).join(',')}`);
    const answers = JSON.stringify([listB.body, askedB.body, (await site(tokenA).get(S)).body]);
    if ([phoneA, phoneB, mailB].some(v => answers.includes(v))) wrong.push('an answer carried a phone or email');
    // A cancels nothing of B's: A's own ring request goes, B's stays
    const cancelA = await site(tokenA).del(`${S}/${slugRing}`);
    if (cancelA.status !== 200 || JSON.stringify(cancelA.body.data?.slugs) !== '[]') wrong.push(`A cancelled: ${cancelA.status} ${JSON.stringify(cancelA.body)}`);
    if ((await alertsOf(accountB.id))[0]?.status !== 'waiting') wrong.push('A cancelled B\'s request');
    if ((await alertsOf(accountA.id))[0]?.status !== 'cancelled') wrong.push('A\'s request was not cancelled');
    const againA = await site(tokenA).post(`${S}/${slugRing}`);
    if (againA.status !== 200 || (await alertsOf(accountA.id)).length !== 2) wrong.push(`asked again after a cancel: ${againA.status} (a new row is expected)`);

    // 6) the check: nothing while out; back in stock, A gets one text (the code only), B one email; each once
    if ((await checkStockAlertsOnce()).queued !== 0) wrong.push('the check answered a product still out of stock');
    await restock(ring.id, 2);
    const checked = await checkStockAlertsOnce();
    if (checked.queued !== 2) wrong.push(`the check answered ${checked.queued} requests (expected 2)`);
    const [textA] = await orm.select().from(storefrontSmsMessages).where(and(eq(storefrontSmsMessages.phoneKey, phoneMatchKey(phoneA)), eq(storefrontSmsMessages.kind, 'stock_back')));
    if (!textA || textA.status !== 'queued' || textA.params !== JSON.stringify({ PRODUCT: `SFA-A-${tag}` }) || textA.orderId !== null) wrong.push(`A's text: ${JSON.stringify(textA)}`);
    const rowsA = await alertsOf(accountA.id);
    if (rowsA[1]?.status !== 'sent' || rowsA[1]?.channel !== 'sms' || rowsA[1]?.smsMessageId !== textA?.id) wrong.push(`A's request after the check: ${JSON.stringify(rowsA[1])}`);
    if ((await alertsOf(accountB.id))[0]?.status !== 'queued') wrong.push('B\'s email was not queued');
    if ((await checkStockAlertsOnce()).queued !== 0) wrong.push('a second check answered again');
    const mailed = await sendDueStockEmailsOnce();
    const mailText = decodeMail(mail.received.at(-1)?.data ?? '');
    if (mailed.sent !== 1 || !mail.received.at(-1)?.to.some(t => t.toLowerCase().includes(mailB)) || !mailText.includes(`انگشتر خبر ${tag}`) || !mailText.includes(`/p/${slugRing}`)) {
      wrong.push(`B's email: ${JSON.stringify(mailed)} ${mailText.slice(0, 300)}`);
    }
    if ((await alertsOf(accountB.id))[0]?.status !== 'sent') wrong.push('B\'s request was not sent');
    if ((await sendDueStockEmailsOnce()).sent !== 0) wrong.push('an email went twice');
    if ((await site(tokenB).get(S)).body.data?.data?.[0]?.status !== 'sent') wrong.push('B\'s list did not say sent');
    // these texts never count against a phone's order texts
    if (await spentSince(orm, 86_400, { phoneKey: phoneMatchKey(phoneA) }) !== 0) wrong.push('a «موجود شد» text counted as an order text');
    if (await spentSince(orm, 86_400, { pool: 'alerts', phoneKey: phoneMatchKey(phoneA) }) !== 1) wrong.push('the alert text was not counted in its own pool');

    // 7) the ERP section: the waiting per product, the messages with the phone and email hidden in part
    const askedBand = await site(tokenA).post(`${S}/${slugBand}`);
    if (askedBand.status !== 200) wrong.push(`ask band: ${askedBand.status}`);
    // B's email changes after the send: the log still names the address it went to (round 2: the column, not today's)
    await orm.update(storefrontBuyerAccounts).set({ email: `other.${mailB}`, emailKey: `other.${mailB}` }).where(eq(storefrontBuyerAccounts.id, accountB.id));
    const view = await erp.get('/api/storefront/stock-alerts');
    await orm.update(storefrontBuyerAccounts).set({ email: mailB, emailKey: mailB }).where(eq(storefrontBuyerAccounts.id, accountB.id));
    const viewText = JSON.stringify(view.body);
    const bandRow = (view.body.data?.products ?? []).find((p: { itemId: number }) => p.itemId === band.id);
    if (view.status !== 200 || bandRow?.waiting !== 1) wrong.push(`the section's products: ${view.status} ${JSON.stringify(bandRow)}`);
    const messages = (view.body.data?.messages ?? []).filter((m: { sku: string }) => m.sku === `SFA-A-${tag}`);
    if (messages.length !== 2 || !messages.some((m: { to: string; channel: string }) => m.channel === 'sms' && m.to === `${phoneA.slice(0, 4)}***${phoneA.slice(-4)}`)
      || !messages.some((m: { to: string; channel: string; status: string }) => m.channel === 'email' && m.to === `bu***@papital-test.example` && m.status === 'sent')) {
      wrong.push(`the section's messages: ${JSON.stringify(messages)}`);
    }
    if ([phoneA, phoneB, mailB].some(v => viewText.includes(v))) wrong.push('the section showed a whole phone or email');

    // 8) a phone at its day's cap waits while another buyer's email on the same product goes; the site's day cap makes a
    //    text wait too, never an email instead; a queued email waits while the switch is off; an old request expires
    const askedBandB = await site(tokenB).post(`${S}/${slugBand}`);
    if (askedBandB.status !== 200) wrong.push(`B asked band: ${askedBandB.status}`);
    await orm.insert(storefrontSmsMessages).values(Array.from({ length: STOCK_ALERT_SMS_PER_PHONE_DAY }, () => ({
      kind: 'stock_back', phone: phoneA, phoneKey: phoneMatchKey(phoneA), params: '{"PRODUCT":"X"}', status: 'sent', sentAt: sql`now()`, provider: 'smsir' as const,
    })));
    await restock(band.id, 1);
    const capped = await checkStockAlertsOnce();
    const bandA = (await alertsOf(accountA.id)).find(r => r.itemId === band.id);
    if (bandA?.status !== 'waiting') wrong.push(`a phone at its day's cap: ${bandA?.status}`);
    if (capped.queued !== 1 || (await alertsOf(accountB.id)).find(r => r.itemId === band.id)?.status !== 'queued') wrong.push(`the other buyer's email beside a capped phone: ${capped.queued}`);
    // the site's day cap is full: A (now with an email too) still waits for a text, it is not sent an email instead
    await orm.update(storefrontBuyerAccounts).set({ email: `a.${mailB}`, emailKey: `a.${mailB}`, emailVerifiedAt: sql`now()` }).where(eq(storefrontBuyerAccounts.id, accountA.id));
    await orm.delete(storefrontSmsMessages).where(and(eq(storefrontSmsMessages.phoneKey, phoneMatchKey(phoneA)), eq(storefrontSmsMessages.params, '{"PRODUCT":"X"}')));
    await orm.insert(storefrontSmsMessages).values(Array.from({ length: STOCK_ALERT_SMS_PER_DAY }, () => ({
      kind: 'stock_back', phone: fillerPhone, phoneKey: phoneMatchKey(fillerPhone), params: '{"PRODUCT":"X"}', status: 'sent', sentAt: sql`now()`, provider: 'smsir' as const,
    })));
    await checkStockAlertsOnce();
    if ((await alertsOf(accountA.id)).find(r => r.itemId === band.id)?.status !== 'waiting') wrong.push('a text over the site\'s day cap was not left waiting');
    await orm.delete(storefrontSmsMessages).where(eq(storefrontSmsMessages.phoneKey, phoneMatchKey(fillerPhone)));
    // the switch off: B's queued email waits; on again, it goes
    await erp.put('/api/storefront/stock-alerts/site', { enabled: false });
    if ((await sendDueStockEmailsOnce()).sent !== 0 || (await alertsOf(accountB.id)).find(r => r.itemId === band.id)?.status !== 'queued') wrong.push('an email went while the switch was off');
    await erp.put('/api/storefront/stock-alerts/site', { enabled: true });
    if ((await sendDueStockEmailsOnce()).sent !== 1) wrong.push('the queued email did not go once the switch was on');
    await restock(band.id, 0);
    await orm.update(storefrontStockAlerts).set({ createdAt: sql`now() - interval '91 days'` }).where(eq(storefrontStockAlerts.id, bandA?.id ?? 0));
    if ((await checkStockAlertsOnce()).expired < 1 || (await alertsOf(accountA.id)).find(r => r.itemId === band.id)?.status !== 'expired') wrong.push('an old request did not expire');
    // a text the provider refused is not «sent» in the buyer's list
    await orm.update(storefrontSmsMessages).set({ status: 'failed', error: 'آزمون' }).where(eq(storefrontSmsMessages.id, textA?.id ?? 0));
    const ringA = ((await site(tokenA).get(S)).body.data?.data ?? []).find((r: { slug: string; status: string }) => r.slug === slugRing && r.status !== 'cancelled');
    if (ringA?.status !== 'failed') wrong.push(`a refused text in the buyer's list: ${JSON.stringify(ringA)}`);
    // a request whose product left the site is cancelled by its address and time only
    await orm.insert(storefrontStockAlerts).values({ accountId: accountA.id, itemId: hidden.id, productName: 'گوشوارهٔ رفته', productSlug: `alert-gone-${tag}` });
    const goneRow = ((await site(tokenA).get(S)).body.data?.data ?? []).find((r: { slug: string }) => r.slug === `alert-gone-${tag}`);
    if (goneRow?.onSite !== false || goneRow?.status !== 'waiting') wrong.push(`a request gone from the site: ${JSON.stringify(goneRow)}`);
    await site(tokenA).del(`${S}/alert-gone-${tag}`);
    if ((await alertsOf(accountA.id)).find(r => r.itemId === hidden.id)?.status !== 'waiting') wrong.push('a cancel without its time took a request gone from the site');
    const goneCancel = await site(tokenA).del(`${S}/alert-gone-${tag}?asked=${encodeURIComponent(String(goneRow?.askedAt ?? ''))}`);
    if (goneCancel.status !== 200 || (await alertsOf(accountA.id)).find(r => r.itemId === hidden.id)?.status !== 'cancelled') wrong.push(`a cancel with its time: ${goneCancel.status}`);

    // 8b) round 2: a queued email whose product is out again waits again; a server's refusal for now is tried again, one
    //     for good is not; a row claimed its most times, or queued over a day, is closed
    const bandOfB = async () => (await alertsOf(accountB.id)).filter(r => r.itemId === band.id).at(-1);
    if ((await site(tokenB).post(`${S}/${slugBand}`)).status !== 200) wrong.push('B could not ask for band again');
    await restock(band.id, 1);
    await checkStockAlertsOnce();
    if ((await bandOfB())?.status !== 'queued') wrong.push(`B's second band email was not queued: ${(await bandOfB())?.status}`);
    await restock(band.id, 0);
    const outAgain = await sendDueStockEmailsOnce();
    const waitsAgain = await bandOfB();
    if (outAgain.sent !== 0 || waitsAgain?.status !== 'waiting' || waitsAgain.channel !== '' || waitsAgain.attempts !== 0) wrong.push(`out of stock again before the email: ${JSON.stringify(outAgain)} ${JSON.stringify(waitsAgain)}`);
    await restock(band.id, 1);
    await checkStockAlertsOnce();
    mail.answers.rcpt = '450 4.2.0 greylisted, try again later';
    const greylisted = await sendDueStockEmailsOnce();
    const triedOnce = await bandOfB();
    if (greylisted.sent !== 0 || triedOnce?.status !== 'queued' || triedOnce.attempts !== 1) wrong.push(`a refusal for now: ${JSON.stringify(greylisted)} ${triedOnce?.status} ${triedOnce?.attempts}`);
    await orm.update(storefrontStockAlerts).set({ nextAttemptAt: sql`now() - interval '1 minute'` }).where(eq(storefrontStockAlerts.id, triedOnce?.id ?? 0));
    mail.answers.rcpt = '550 5.1.1 no such mailbox';
    await sendDueStockEmailsOnce();
    if ((await bandOfB())?.status !== 'failed') wrong.push(`a refusal for good was not failed: ${(await bandOfB())?.status}`);
    mail.answers.rcpt = '250 ok';
    // round 3: out of stock again while the buyer asked anew meanwhile: the queued one is closed, never stuck
    await restock(band.id, 0);
    if ((await site(tokenB).post(`${S}/${slugBand}`)).status !== 200) wrong.push('B could not ask for band a third time');
    await restock(band.id, 1);
    await checkStockAlertsOnce();
    const queuedBand = await bandOfB();
    await restock(band.id, 0);
    if ((await site(tokenB).post(`${S}/${slugBand}`)).status !== 200) wrong.push('B could not ask anew while an email was queued');
    await sendDueStockEmailsOnce();
    const [closedBand] = await orm.select({ status: storefrontStockAlerts.status }).from(storefrontStockAlerts).where(eq(storefrontStockAlerts.id, queuedBand?.id ?? 0));
    if (queuedBand?.status !== 'queued' || closedBand?.status !== 'failed' || (await bandOfB())?.status !== 'waiting') wrong.push(`out again beside a new request: ${queuedBand?.status} ${closedBand?.status} ${(await bandOfB())?.status}`);
    // round 3: a sent email whose row cannot take the address it went to is still marked sent, and never sent again
    await restock(band.id, 1);
    await checkStockAlertsOnce();
    await orm.execute(sql`ALTER TABLE storefront_stock_alerts ADD CONSTRAINT chk_test_no_sent_to CHECK (sent_to = '') NOT VALID`);
    const mailsBefore = mail.received.length;
    const unrecorded = await sendDueStockEmailsOnce();
    await orm.execute(sql`ALTER TABLE storefront_stock_alerts DROP CONSTRAINT IF EXISTS chk_test_no_sent_to`);
    await orm.update(storefrontStockAlerts).set({ nextAttemptAt: sql`now() - interval '1 minute'` }).where(eq(storefrontStockAlerts.id, (await bandOfB())?.id ?? 0));
    await sendDueStockEmailsOnce();
    const keptSent = await bandOfB();
    if (unrecorded.sent !== 1 || keptSent?.status !== 'sent' || keptSent.sentTo !== '' || mail.received.length !== mailsBefore + 1) {
      wrong.push(`a sent email its row could not take: ${JSON.stringify(unrecorded)} ${keptSent?.status} '${keptSent?.sentTo}' ${mail.received.length - mailsBefore} mails`);
    }
    // round 3: «موجود شدن کالا» texts wait while the switch is off, the other texts go; on again, they go too
    await erp.put('/api/storefront/stock-alerts/site', { enabled: false });
    const [heldText, otherText] = await orm.insert(storefrontSmsMessages).values([
      { kind: 'stock_back', phone: phoneA, phoneKey: phoneMatchKey(phoneA), params: '{"PRODUCT":"Y"}', status: 'queued', provider: 'smsir' as const },
      { kind: 'order_paid', phone: phoneA, phoneKey: phoneMatchKey(phoneA), params: '{}', status: 'queued', provider: 'smsir' as const },
    ]).returning({ id: storefrontSmsMessages.id });
    await sendDueMessagesOnce();
    const textsOf = async () => orm.select({ id: storefrontSmsMessages.id, status: storefrontSmsMessages.status, attempts: storefrontSmsMessages.attempts })
      .from(storefrontSmsMessages).where(inArray(storefrontSmsMessages.id, [heldText.id, otherText.id])).orderBy(asc(storefrontSmsMessages.id));
    const whileOff = await textsOf();
    if (whileOff[0]?.status !== 'queued' || whileOff[0]?.attempts !== 0 || whileOff[1]?.status === 'queued') wrong.push(`the texts while the switch was off: ${JSON.stringify(whileOff)}`);
    await erp.put('/api/storefront/stock-alerts/site', { enabled: true });
    await sendDueMessagesOnce();
    if ((await textsOf())[0]?.status !== 'sent') wrong.push(`the held text once the switch was on: ${JSON.stringify(await textsOf())}`);
    await restock(band.id, 0);
    const [claimedOut] = await orm.insert(storefrontStockAlerts).values({
      accountId: accountB.id, itemId: gem.id, productName: 'آزمون', productSlug: slugGem, status: 'queued', channel: 'email', attempts: 3, nextAttemptAt: sql`now() - interval '1 minute'`, notifiedAt: sql`now()`,
    }).returning({ id: storefrontStockAlerts.id });
    const [stale] = await orm.insert(storefrontStockAlerts).values({
      accountId: accountB.id, itemId: hidden.id, productName: 'آزمون', productSlug: slugHidden, status: 'queued', channel: 'email', notifiedAt: sql`now() - interval '25 hours'`,
    }).returning({ id: storefrontStockAlerts.id });
    const closedRun = await sendDueStockEmailsOnce();
    const closedRows = await orm.select({ id: storefrontStockAlerts.id, status: storefrontStockAlerts.status, error: storefrontStockAlerts.error }).from(storefrontStockAlerts)
      .where(inArray(storefrontStockAlerts.id, [claimedOut.id, stale.id])).orderBy(asc(storefrontStockAlerts.id));
    if (closedRun.sent !== 0 || closedRows.some(r => r.status !== 'failed') || !closedRows[0]?.error.includes('نامعلوم') || !closedRows[1]?.error.includes('یک روز')) {
      wrong.push(`a row at its most tries or queued a day: ${JSON.stringify(closedRun)} ${JSON.stringify(closedRows)}`);
    }

    // 9) the cap: an account with the most waiting requests is refused (409)
    const others: Array<{ id: number }> = [];
    for (let i = 0; i < STOCK_ALERTS_WAITING_MAX; i++) others.push(await createTestItem({ name: `پرکنندهٔ خبر ${tag} ${i}`, code: `SFA-F${i}-${tag}`, stocks: { '': 0 } }));
    itemIds.push(...others.map(o => o.id));
    await orm.insert(storefrontStockAlerts).values(others.map(o => ({ accountId: accountA.id, itemId: o.id, productName: 'کالای آزمون', productSlug: `filler-${o.id}` })));
    const full = await site(tokenA).post(`${S}/${slugBand}`);
    if (full.status !== 409 || full.body.code !== 'STOREFRONT_STOCK_ALERTS_FULL') wrong.push(`a full list: ${full.status} ${full.body.code}`);
    const auditRows = await orm.select({ details: activityLogs.details }).from(activityLogs).where(eq(activityLogs.entity, 'خبر موجود شدن سایت')).orderBy(sql`${activityLogs.id} desc`).limit(5);
    if (auditRows.length === 0 || auditRows.some(r => [phoneA, phoneB, mailB].some(v => JSON.stringify(r.details).includes(v)))) wrong.push('the audit rows are missing or name a phone or email');

    // 9b) round 2: a pass sends more than one batch (21 emails due; these products are off the site, so each is closed
    //     with that reason)
    await orm.insert(storefrontStockAlerts).values([...others, ...others.slice(0, 1)].map(o => ({
      accountId: accountB.id, itemId: o.id, productName: 'کالای آزمون', productSlug: `filler-${o.id}`, status: 'queued', channel: 'email', notifiedAt: sql`now()`,
    })));
    // with no time left a pass stops after one batch; with time, it takes the rest
    const oneBatch = await sendDueStockEmailsOnce(0);
    const batches = await sendDueStockEmailsOnce();
    if (oneBatch.failed !== 10 || batches.failed !== STOCK_ALERTS_WAITING_MAX + 1 - 10) wrong.push(`passes over ${STOCK_ALERTS_WAITING_MAX + 1} emails due: ${JSON.stringify(oneBatch)} ${JSON.stringify(batches)}`);
    // 9c) round 2: the account taken over by its phone's owner: the maker's requests leave the buyer's list
    await cancelWaitingAlertsOf(orm, accountB.id, systemNowUtcIso());
    const takenList = await site(tokenB).get(S);
    if (takenList.status !== 200 || (takenList.body.data?.data ?? []).length !== 0) wrong.push(`the maker's requests after a takeover: ${JSON.stringify(takenList.body.data?.data)}`);

    // 10) while the site takes no orders, nothing is open
    const closing = await shop(false, Number((await erp.get('/api/storefront/settings')).body.data.version));
    if (closing.status !== 200) throw new Error(`close orders: ${closing.status} ${JSON.stringify(closing.body)}`);
    if ((await site(tokenA).get(S)).status !== 404) wrong.push('the list was open while no orders were taken');

    if (wrong.length > 0) throw new Error(wrong.join(' | '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'every route was 404 and the check idle while the switch was off; it turned on with one audit row; a guest was 401; an account with no proven way was refused; an account asked once for a product out of stock on the site, not one in stock, off the site or malformed; cancels touched only its own; the check sent one text with the item code to the proven phone and one email naming the product and its page, each once, not counted as order texts; the ERP section counted the waiting and hid phones and emails in part; a phone at its cap waited; an old request expired; a full list was 409; nothing was open while no orders were taken',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? `${err.message} ${err.stack ?? ''}` : String(err),
    }));
  } finally {
    if (phoneKeys.length > 0) {
      const ids = (await orm.select({ id: storefrontBuyerAccounts.id }).from(storefrontBuyerAccounts)
        .where(inArray(storefrontBuyerAccounts.phoneKey, phoneKeys)).catch(() => [])).map(r => r.id);
      if (ids.length > 0) {
        await orm.delete(storefrontStockAlerts).where(inArray(storefrontStockAlerts.accountId, ids)).catch(() => undefined);
        await orm.delete(storefrontBuyerSessions).where(inArray(storefrontBuyerSessions.accountId, ids)).catch(() => undefined);
        await orm.delete(storefrontBuyerAccounts).where(inArray(storefrontBuyerAccounts.id, ids)).catch(() => undefined);
      }
      await orm.delete(storefrontSmsMessages).where(inArray(storefrontSmsMessages.phoneKey, phoneKeys)).catch(() => undefined);
    }
    if (itemIds.length > 0) {
      await orm.delete(storefrontProducts).where(inArray(storefrontProducts.itemId, itemIds)).catch(() => undefined);
      await orm.update(itemPrices).set({ isDeleted: 1 }).where(inArray(itemPrices.itemId, itemIds)).catch(() => undefined);
      await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, itemIds)).catch(() => undefined);
    }
    if (bankId !== null) await orm.update(bankAccounts).set({ isActive: 0, isDeleted: 1 }).where(eq(bankAccounts.id, bankId)).catch(() => undefined);
    await orm.delete(appSettings).where(like(appSettings.key, 'sf\\_%')).catch(() => undefined);
    if (savedSettings.length > 0) await orm.insert(appSettings).values(savedSettings).catch(() => undefined);
    if (savedStrategies.length > 0) {
      await orm.update(appSettings).set({ value: savedStrategies[0].value }).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    } else {
      await orm.delete(appSettings).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    }
    if (savedEmailEnv === undefined) delete process.env[EMAIL_TEST_SMTP_ENV];
    else process.env[EMAIL_TEST_SMTP_ENV] = savedEmailEnv;
    await mail.close().catch(() => undefined);
    await sms.close().catch(() => undefined);
    if (savedSmsBase === undefined) delete process.env.ERP_SMS_TEST_API_BASE;
    else process.env.ERP_SMS_TEST_API_BASE = savedSmsBase;
    await orm.execute(sql`ALTER TABLE storefront_stock_alerts DROP CONSTRAINT IF EXISTS chk_test_no_sent_to`).catch(() => undefined);
    invalidateSettingsCache();
    forgetOnSale();
  }
  return results;
}
