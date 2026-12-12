import request from 'supertest';
import { and, asc, desc, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { fakeMailServer, fakeSmsServer } from './storefrontEmailTestServers.js';
import { orm } from '../../db/drizzle.js';
import {
  accounts, activityLogs, appSettings, bankAccounts, customers, itemPrices, items, notifications, storefrontBuyerAccounts, storefrontBuyerSessions, storefrontEmailCodes,
  storefrontOrders, storefrontProducts, storefrontShippingMethods, storefrontSmsCodes, storefrontSmsMessages, warehouses,
} from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { phoneMatchKey } from '../../lib/search/phoneMatchKey.js';
import { EMAIL_TEST_SMTP_ENV } from '../../services/storefront/storefrontEmailClient.js';

/**
 * v12 «ورود بی کد» (owner's ask of 10 Azar 1405): with the SMS texts and the email both set up, the owner's switch in the
 * SMS settings turns every login code off, on real Express routes and PostgreSQL, against a fake SMS service and a fake
 * mail server:
 *
 * - The switch is saved with one audit row naming it, and a later save that leaves it out keeps it.
 * - The site's flags say no code way (`smsLogin`, `emailLogin` and, site review fix 2, `stockAlertsReachable` false); the SMS and email code routes, asking and
 *   verifying, are 404 and nothing is sent; an email sign-up still needs its proof (422).
 * - A phone-only sign-up without a proof is 201 with the phone unproven, and the password signs in by that phone.
 * - A guest order and an anonymous wholesale form without a proof are 201; the order's and the applicant's phones stay
 *   unproven and the application waits for a colleague.
 * - Off again: the flags come back; a guest order, a phone-only sign-up, a wholesale form and an order of the account
 *   made in the switch (its phone unproven) are refused without a proof; the phone's owner signs in by SMS, which takes
 *   that account: its old password stops working.
 */

interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

const VALID_CARD = '6037991234567893';
const VALID_IBAN = 'IR050170000000123456789012';
const SMS_KEY = 'TestSmsKey0123456789abcdefXYZ';
const PRICE = '9000000';

export async function runStorefrontCodesOffV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_codes_off_v12';
  if (!shouldRun(id, 'v12', 'storefront', 'sms', 'email', 'accounts', 'orders', 'security')) return results;

  const name = 'v12 codes-off switch: the owner\'s switch turns every login code off; a phone sign-up, a password sign-in, a guest order and a wholesale form go without a proof and leave the phone unproven; off again, proofs are asked again and an SMS sign-in takes the account made in the switch';
  const tStart = Date.now();
  const itemIds: number[] = [];
  const phoneKeys: string[] = [];
  const customerIds: number[] = [];
  let bankId: number | null = null;
  let methodId: number | null = null;
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  const savedBase = process.env.ERP_SMS_TEST_API_BASE;
  const savedEmailEnv = process.env[EMAIL_TEST_SMTP_ENV];
  const tag = String(Date.now()).slice(-7);
  const sms = await fakeSmsServer();
  const mail = await fakeMailServer();
  try {
    process.env.ERP_SMS_TEST_API_BASE = sms.base;
    process.env[EMAIL_TEST_SMTP_ENV] = `127.0.0.1:${mail.port}`;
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
    const [phoneA, phoneB, phoneC, phoneD] = ['0941', '0942', '0943', '0944'].map(p => `${p}${tag}`);
    phoneKeys.push(...[phoneA, phoneB, phoneC, phoneD].map(p => phoneMatchKey(p)));

    // the shop: a retail list, one item, a flat shipping method, the site on and ordering
    const retailList = `تکی بی کد ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = 'titles' in current ? current.titles : [];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify([...strategies, retailList]) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify([...strategies, retailList]) } });
    invalidateSettingsCache();
    const [warehouse] = await orm.select({ code: warehouses.code }).from(warehouses).where(eq(warehouses.isActive, 1)).orderBy(asc(warehouses.id)).limit(1);
    const item = await createTestItem({ name: `گوشواره بی کد ${tag}`, code: `SFN-A-${tag}`, stocks: { '': 10 } });
    itemIds.push(item.id);
    await orm.insert(itemPrices).values({ itemId: item.id, title: retailList, price: money(PRICE), currency: 'IRR' });
    const [ledger] = await orm.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.code, '1001'), eq(accounts.isDeleted, 0)));
    const [bank] = await orm.insert(bankAccounts).values({
      code: `ERP-TEST-SFN-${tag}`, title: 'ERP-TEST-MARKER حساب سایت بی کد', type: 'bank', currency: 'IRR',
      accountId: ledger?.id ?? null, initialBalance: money(0), currentBalance: money(0),
    }).returning({ id: bankAccounts.id });
    bankId = bank.id;
    const read = await erp.get('/api/storefront/settings');
    const saved = await erp.put('/api/storefront/settings', {
      cardNumber: VALID_CARD, cardHolder: 'گالری پاپیتال', bankName: 'ملت', iban: VALID_IBAN, freeShippingThreshold: '',
      reservationHours: 24, retailPriceList: retailList, wholesalePriceList: '', lowStockThreshold: 0, stockDisplay: 'count',
      warehouseCode: warehouse.code, whatsappNumber: '', whatsappEnabled: false, enabled: true, ordersEnabled: true, treasuryAccountId: bank.id,
      openOrdersPerPhone: 20, version: Number(read.body.data.version),
    });
    if (saved.status !== 200) throw new Error(`save settings: ${saved.status} ${JSON.stringify(saved.body)}`);
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    const method = await erp.post('/api/storefront/shipping-methods', {
      code: `sfn-${tag}`, title: 'پست آزمون بی کد', description: '', pricing: 'flat', flatRate: '500000', isActive: true,
      isFreeShippingEligible: false, sortOrder: 1, rates: [],
    });
    if (method.status !== 201) throw new Error(`create shipping: ${method.status} ${JSON.stringify(method.body)}`);
    methodId = Number(method.body.data.id);
    const slug = `codes-off-earring-${tag}`;
    const pub = await erp.put(`/api/storefront/products/${item.id}`, { published: true, slug, seoTitle: '', seoDescription: '', sortOrder: 0, version: 0 });
    if (pub.status !== 200) throw new Error(`publish ${slug}: ${pub.status} ${JSON.stringify(pub.body)}`);
    let ipCount = 10;
    const site = (session = '') => {
      const ip = `10.57.0.${ipCount++}`;
      return {
        get: (url: string) => request(app).get(url).set('Authorization', `Bearer ${apiKey}`).set('X-Storefront-Client-IP', ip).set('X-Buyer-Session', session),
        post: (url: string, body: Body) => request(app).post(url).set('Authorization', `Bearer ${apiKey}`).set('X-Storefront-Client-IP', ip).set('X-Buyer-Session', session).send(body),
      };
    };
    const publicFlags = async () => {
      invalidateSettingsCache();
      const res = await site().get('/api/storefront/v1/settings');
      // site review fix 2: and whether a new account could be told «موجود شد» (a code proves its email here)
      return `${res.body.data?.smsLogin}/${res.body.data?.emailLogin}/${res.body.data?.stockAlertsReachable}`;
    };

    // the texts on with a login template, and the email on
    const smsView = (await erp.get('/api/storefront/sms/settings')).body.data;
    const smsOn = await erp.put('/api/storefront/sms/settings', {
      enabled: true, provider: 'smsir', apiKey: smsView.apiKey?.configured ? '' : SMS_KEY, clearApiKey: false, templates: { otp: '111' }, hourlyCap: 200,
      loginPaused: false, codesOff: false, version: smsView.version,
    });
    if (smsOn.status !== 200) throw new Error(`sms settings: ${smsOn.status} ${JSON.stringify(smsOn.body)}`);
    const emailView = (await erp.get('/api/storefront/email/settings')).body.data;
    const emailOn = await erp.put('/api/storefront/email/settings', {
      enabled: true, host: '127.0.0.1', port: mail.port, security: 'none', username: '', password: '', clearPassword: true,
      fromAddress: `shop.${tag}@papital-test.example`, fromName: 'پاپیتال', version: emailView.version,
    });
    if (emailOn.status !== 200 || emailOn.body.data?.ready !== true) throw new Error(`email settings: ${emailOn.status} ${JSON.stringify(emailOn.body)}`);
    if (await publicFlags() !== 'true/true/true') wrong.push(`the flags with both ways on: ${await publicFlags()}`);

    // the owner's switch: on, with one audit row that names it
    const codesSwitch = async (codesOff: boolean | undefined) => {
      const view = (await erp.get('/api/storefront/sms/settings')).body.data;
      const res = await erp.put('/api/storefront/sms/settings', {
        enabled: view.enabled, provider: view.provider, apiKey: '', clearApiKey: false, templates: view.templates, hourlyCap: view.hourlyCap,
        orderHourlyCap: view.orderHourlyCap, loginPaused: view.loginPaused, ...(codesOff === undefined ? {} : { codesOff }), version: view.version,
      });
      if (res.status !== 200) throw new Error(`codes switch ${codesOff}: ${res.status} ${JSON.stringify(res.body)}`);
      return res.body.data as { codesOff: boolean };
    };
    const switchedOn = await codesSwitch(true);
    const [audit] = await orm.select({ details: activityLogs.details }).from(activityLogs)
      .where(and(eq(activityLogs.entity, 'فروشگاه سایت'), eq(activityLogs.entityId, 'sms'))).orderBy(desc(activityLogs.id)).limit(1);
    const auditText = JSON.stringify(audit?.details ?? '');
    if (switchedOn.codesOff !== true || !auditText.includes('codesOff')) wrong.push(`the switch on: view ${switchedOn.codesOff}, audit ${auditText}`);
    // review: a save that leaves the switch out (an older screen) keeps it
    const kept = await codesSwitch(undefined);
    if (kept.codesOff !== true) wrong.push('a save without the switch turned it off');

    // 1) no code way: the flags, an SMS code and an email code
    const flagsOff = await publicFlags();
    const offMail = `codes.off.${tag}@papital-test.example`;
    const smsCode = await site().post('/api/storefront/v1/auth/otp/request', { phone: phoneA });
    const smsVerify = await site().post('/api/storefront/v1/auth/otp/verify', { phone: phoneA, code: '123456' });
    const emailCode = await site().post('/api/storefront/v1/auth/email-code/request', { email: offMail });
    const emailVerify = await site().post('/api/storefront/v1/auth/email-code/verify', { email: offMail, code: '123456' });
    const codeAnswers = [smsCode.status, smsVerify.status, emailCode.status, emailVerify.status].join('/');
    if (flagsOff !== 'false/false/false' || codeAnswers !== '404/404/404/404' || sms.bodies.length !== 0 || mail.received.length !== 0) {
      wrong.push(`with the switch on: flags ${flagsOff}, the SMS and email code routes ${codeAnswers}, ${sms.bodies.length} texts and ${mail.received.length} mails sent`);
    }
    // an email still needs its proof: no account is made of an email nobody proved
    const byEmail = await site().post('/api/storefront/v1/auth/register', { name: `Email Buyer ${tag}`, email: offMail, password: `Pass-${tag}-word` });
    if (byEmail.status !== 422) wrong.push(`an email sign-up with the switch on: ${byEmail.status} ${JSON.stringify(byEmail.body)}`);

    // 2) a phone-only sign-up without a proof, then the password signs in by that phone
    const PASSWORD = `Pass-${tag}-word`;
    const made = await site().post('/api/storefront/v1/auth/register', { name: `بی کد ${tag}`, phone: phoneA, password: PASSWORD });
    const [account] = await orm.select().from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.phoneKey, phoneMatchKey(phoneA)));
    if (made.status !== 201 || !account || account.phoneVerifiedAt !== null) wrong.push(`a phone sign-up: ${made.status} ${JSON.stringify(made.body)}, proven ${account?.phoneVerifiedAt}`);
    const signIn = await site().post('/api/storefront/v1/auth/login', { phone: phoneA, password: PASSWORD });
    if (signIn.status !== 200) wrong.push(`a password sign-in: ${signIn.status} ${JSON.stringify(signIn.body)}`);

    // 3) a guest order and an anonymous wholesale form without a proof
    const order = (phone: string, requestKey: string): Body => ({
      requestKey, recipientName: `خریدار بی کد ${tag}`, phone, province: 'تهران', city: 'تهران', address: 'خیابان آزمون، پلاک ۹',
      postalCode: '1234567890', note: '', shippingMethod: `sfn-${tag}`, lines: [{ slug, quantity: 1 }],
    });
    const guest = await site().post('/api/storefront/v1/orders', order(phoneB, `rk-off-a-${tag}`));
    if (guest.status !== 201) wrong.push(`a guest order: ${guest.status} ${JSON.stringify(guest.body)}`);
    else {
      const [row] = await orm.select().from(storefrontOrders).where(eq(storefrontOrders.orderNumber, String(guest.body.data.order.number)));
      customerIds.push(row.customerId);
      if (row.phoneProven !== 0) wrong.push(`the guest order's phone_proven ${row.phoneProven}`);
    }
    const wholesale = await site().post('/api/storefront/v1/wholesale/apply', {
      name: `عمده بی کد ${tag}`, companyName: `شرکت بی کد ${tag}`, city: 'تهران', phone: phoneC, nationalId: '', economicCode: '', note: '',
    });
    const [applicant] = await orm.select().from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.phoneKey, phoneMatchKey(phoneC)));
    if (wholesale.status !== 201 || applicant?.phoneVerifiedAt !== null || applicant?.applicationStatus !== 'pending') {
      wrong.push(`a wholesale form: ${wholesale.status} ${JSON.stringify(wholesale.body)}, proven ${applicant?.phoneVerifiedAt}, application ${applicant?.applicationStatus}`);
    }

    // 4) off again: the flags come back and a proof is asked again
    const switchedOff = await codesSwitch(false);
    const flagsBack = await publicFlags();
    const guestAgain = await site().post('/api/storefront/v1/orders', order(phoneB, `rk-off-b-${tag}`));
    const signUpAgain = await site().post('/api/storefront/v1/auth/register', { name: `بی کد دوم ${tag}`, phone: phoneD, password: PASSWORD });
    const wholesaleAgain = await site().post('/api/storefront/v1/wholesale/apply', {
      name: `عمده بی کد دوم ${tag}`, companyName: `شرکت بی کد دوم ${tag}`, city: 'تهران', phone: phoneD, nationalId: '', economicCode: '', note: '',
    });
    // the account made in the switch, signed in with its unproven phone, orders only with a proof again
    const accountOrder = await site(String(signIn.body.data?.sessionToken ?? '')).post('/api/storefront/v1/orders', order(phoneA, `rk-off-c-${tag}`));
    const refusals = [guestAgain.status, signUpAgain.status, wholesaleAgain.status, accountOrder.status].join('/');
    if (switchedOff.codesOff !== false || flagsBack !== 'true/true/true' || refusals !== '422/422/422/422') {
      wrong.push(`the switch off: view ${switchedOff.codesOff}, flags ${flagsBack}, a guest order, a phone sign-up, a wholesale form and the unproven account's order ${refusals}`);
    }

    // 5) the phone's owner signs in by SMS and takes the account made in the switch: the old password stops working
    const buyer = site();
    const asked = await buyer.post('/api/storefront/v1/auth/otp/request', { phone: phoneA });
    const code = String((JSON.parse(sms.bodies.at(-1) ?? '{}') as { parameters?: Array<{ value: string }> }).parameters?.[0]?.value ?? '');
    const verified = await buyer.post('/api/storefront/v1/auth/otp/verify', { phone: phoneA, code });
    const smsLogin = await buyer.post('/api/storefront/v1/auth/sms-login', { phone: phoneA, phoneProof: String(verified.body.data?.phoneProof ?? '') });
    const oldPassword = await site().post('/api/storefront/v1/auth/login', { phone: phoneA, password: PASSWORD });
    if (asked.status !== 202 || smsLogin.status !== 200 || oldPassword.status !== 401) {
      wrong.push(`the owner's SMS sign-in: code ${asked.status}, sign-in ${smsLogin.status} ${JSON.stringify(smsLogin.body)}, the old password ${oldPassword.status}`);
    }

    // 6) site review fix 2 (review of #581): with the email off, only the texts can tell a new account «موجود شد»: the
    // template «موجود شدن کالا» beside a login code that proves a phone, and not while «حالت بی پیامک» stops the codes
    const emailNow = (await erp.get('/api/storefront/email/settings')).body.data;
    const emailOff = await erp.put('/api/storefront/email/settings', {
      enabled: false, host: '127.0.0.1', port: mail.port, security: 'none', username: '', password: '', clearPassword: true,
      fromAddress: `shop.${tag}@papital-test.example`, fromName: 'پاپیتال', version: emailNow.version,
    });
    if (emailOff.status !== 200) throw new Error(`email off: ${emailOff.status} ${JSON.stringify(emailOff.body)}`);
    const smsSave = async (templates: Record<string, string>, loginPaused: boolean) => {
      const view = (await erp.get('/api/storefront/sms/settings')).body.data;
      const res = await erp.put('/api/storefront/sms/settings', {
        enabled: view.enabled, provider: view.provider, apiKey: '', clearApiKey: false, templates, hourlyCap: view.hourlyCap,
        orderHourlyCap: view.orderHourlyCap, loginPaused, codesOff: false, version: view.version,
      });
      if (res.status !== 200) throw new Error(`sms save: ${res.status} ${JSON.stringify(res.body)}`);
    };
    const smsOnly = await publicFlags();
    await smsSave({ otp: '111', stock_back: '222' }, false);
    const withStockBack = await publicFlags();
    await smsSave({ otp: '111', stock_back: '222' }, true);
    const paused = await publicFlags();
    await smsSave({ stock_back: '222' }, false);
    const noLogin = await publicFlags();
    if ([smsOnly, withStockBack, paused, noLogin].join(' ') !== 'true/false/false true/false/true false/false/false false/false/false') {
      wrong.push(`the texts alone: a login template ${smsOnly}, with the stock-back template ${withStockBack}, paused ${paused}, no login template ${noLogin}`);
    }

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'with the texts and the email on, the owner\'s switch was saved with an audit row and kept by a save without it; the site\'s flags said no code way, the SMS and email code routes were 404 and nothing was sent, and an email sign-up was 422; a phone-only sign-up without a proof was 201 with the phone unproven and its password signed in; a guest order (phone unproven) and a wholesale form (phone unproven, pending) without a proof were 201; switched off, the flags came back, a guest order, a phone sign-up, a wholesale form and the unproven account\'s order without a proof were 422, and the phone owner\'s SMS sign-in took the account so its old password was 401; with the email off, a new account could be told of a restock only with the stock-back template beside a login code, and not while the codes were paused',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? `${err.message} ${err.stack ?? ''}` : String(err),
    }));
  } finally {
    await orm.delete(notifications).where(like(notifications.title, `%${tag}%`)).catch(() => undefined);
    if (customerIds.length > 0) await orm.update(customers).set({ isDeleted: 1 }).where(inArray(customers.id, customerIds)).catch(() => undefined);
    await sms.close().catch(() => undefined);
    await mail.close().catch(() => undefined);
    if (savedBase === undefined) delete process.env.ERP_SMS_TEST_API_BASE;
    else process.env.ERP_SMS_TEST_API_BASE = savedBase;
    if (savedEmailEnv === undefined) delete process.env[EMAIL_TEST_SMTP_ENV];
    else process.env[EMAIL_TEST_SMTP_ENV] = savedEmailEnv;
    await orm.delete(storefrontEmailCodes).where(like(storefrontEmailCodes.emailKey, '%@papital-test.example')).catch(() => undefined);
    if (phoneKeys.length > 0) {
      await orm.delete(storefrontSmsMessages).where(inArray(storefrontSmsMessages.phoneKey, phoneKeys)).catch(() => undefined);
      await orm.delete(storefrontSmsCodes).where(inArray(storefrontSmsCodes.phoneKey, phoneKeys)).catch(() => undefined);
      await orm.delete(storefrontOrders).where(inArray(storefrontOrders.phoneKey, phoneKeys)).catch(() => undefined);
      const ids = (await orm.select({ id: storefrontBuyerAccounts.id }).from(storefrontBuyerAccounts)
        .where(inArray(storefrontBuyerAccounts.phoneKey, phoneKeys)).catch(() => [])).map(r => r.id);
      if (ids.length > 0) {
        await orm.delete(storefrontBuyerSessions).where(inArray(storefrontBuyerSessions.accountId, ids)).catch(() => undefined);
        await orm.delete(storefrontBuyerAccounts).where(inArray(storefrontBuyerAccounts.id, ids)).catch(() => undefined);
      }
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
