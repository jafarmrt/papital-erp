import { createHash } from 'crypto';
import type request from 'supertest';
import { and, desc, eq, gt, like, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { notifications, storefrontEmailCodes } from '../../db/schema.js';
import { EMAIL_CODE_TTL_SECONDS } from '../../lib/storefront/storefrontEmailRules.js';
import { SMS_FAILURE_PAUSE_COUNT, SMS_FAILURE_PAUSE_MINUTES, SMS_FAILURE_PAUSE_VISITORS } from '../../lib/storefront/storefrontSmsRules.js';
import { EMAIL_TEST_SMTP_ENV } from '../../services/storefront/storefrontEmailClient.js';
import { STOREFRONT_BOT_USER } from '../../services/storefront/storefrontCustomer.js';
import { warnIfEmailCodesFailing } from '../../services/storefront/storefrontSmsBudget.js';

type Body = Record<string, unknown>;
export interface FailingEmailContext {
  erp: { get: (url: string) => request.Test; put: (url: string, body: Body) => request.Test; post: (url: string, body?: Body) => request.Test };
  /** a new visitor of the site (its own network address) */
  site: () => { post: (url: string, body: Body) => request.Test };
  tag: string;
  emailKeys: string[];
  wrong: string[];
}

/**
 * v12 phase 10 (launch pack, TD-1395), a step of `reg_storefront_email_orders_v12_p8e` with the site's email on (the
 * test's mail server on this machine) and the texts on: the latest email codes all unsent from several visitors ring one
 * bell to the email section and the section says so. One visitor's unsent codes and a code still being sent say nothing;
 * a real request whose mail is refused closes its code and rings the bell itself; a newer sent code, a test mail that went
 * out and aged failures clear it. The codes it adds go in `emailKeys` for the test's clean-up.
 */
export async function failingEmailCodeSteps(ctx: FailingEmailContext): Promise<void> {
  const { tag, emailKeys, wrong } = ctx;
  const mailTitle = 'ایمیل‌های کد سایت فرستاده نمی‌شوند';
  const ours = and(eq(notifications.senderName, STOREFRONT_BOT_USER), eq(notifications.title, mailTitle));
  const mailBells = async () => (await orm.select({ id: notifications.id }).from(notifications)
    .where(and(ours, gt(notifications.createdAt, sql`now() - interval '5 minutes'`)))).length;
  await orm.delete(notifications).where(ours);
  let failRound = 0;
  const failMails = async (count: number, visitors: number) => {
    failRound += 1;
    const keys = Array.from({ length: count }, (_, i) => `fail-${tag}-${failRound}-${i}@example.com`);
    emailKeys.push(...keys);
    await orm.insert(storefrontEmailCodes).values(keys.map((emailKey, i) => ({
      emailKey, codeHash: createHash('sha256').update(`mail-code-${tag}-${failRound}-${i}`).digest('hex'),
      addressKey: createHash('sha256').update(`mail-visitor-${tag}-${i % visitors}`).digest('hex'),
      expiresAt: new Date().toISOString(), sent: 0,
    })));
    return keys;
  };
  const ageMailFailures = () => orm.update(storefrontEmailCodes)
    .set({ createdAt: sql`now() - make_interval(mins => ${SMS_FAILURE_PAUSE_MINUTES + 1})`, expiresAt: sql`now() - make_interval(mins => ${SMS_FAILURE_PAUSE_MINUTES + 1})` })
    .where(like(storefrontEmailCodes.emailKey, `fail-${tag}-%`));
  const sendingFails = async () => (await ctx.erp.get('/api/storefront/email/settings')).body.data?.sendingFails;

  // one visitor's unsent codes (a script asking codes for addresses that bounce) say nothing
  await failMails(SMS_FAILURE_PAUSE_COUNT, 1);
  await warnIfEmailCodesFailing();
  if (await mailBells() !== 0 || await sendingFails() !== false) wrong.push(`one visitor's unsent email codes: ${await mailBells()} bells, sendingFails ${await sendingFails()}`);
  await ageMailFailures();

  // a code still in its time and unsent is being sent now: it hides the failures behind it
  const lastKeys = await failMails(SMS_FAILURE_PAUSE_COUNT, SMS_FAILURE_PAUSE_VISITORS);
  const lastKey = lastKeys[lastKeys.length - 1];
  await orm.update(storefrontEmailCodes).set({ expiresAt: sql`now() + interval '10 minutes'` }).where(eq(storefrontEmailCodes.emailKey, lastKey));
  if (await sendingFails() !== false) wrong.push('an email code still being sent counted as a failure');
  await orm.delete(storefrontEmailCodes).where(eq(storefrontEmailCodes.emailKey, lastKey));

  // the fifth failure is a real request: without the test variable this machine's mail server is refused at the send, so
  // the code is closed at once, the visitor gets 503 and the request itself rings the bell
  const realKey = `fail-${tag}-real@example.com`;
  emailKeys.push(realKey);
  const savedEnv = process.env[EMAIL_TEST_SMTP_ENV];
  delete process.env[EMAIL_TEST_SMTP_ENV];
  let refused: request.Response;
  try {
    refused = await ctx.site().post('/api/storefront/v1/auth/email-code/request', { email: realKey });
  } finally {
    if (savedEnv === undefined) delete process.env[EMAIL_TEST_SMTP_ENV];
    else process.env[EMAIL_TEST_SMTP_ENV] = savedEnv;
  }
  const [realRow] = await orm.select({ sent: storefrontEmailCodes.sent, closedEarly: sql<boolean>`${storefrontEmailCodes.expiresAt} < ${storefrontEmailCodes.createdAt} + make_interval(secs => ${EMAIL_CODE_TTL_SECONDS})` })
    .from(storefrontEmailCodes).where(eq(storefrontEmailCodes.emailKey, realKey)).orderBy(desc(storefrontEmailCodes.id)).limit(1);
  if (refused.status !== 503 || refused.body.code !== 'STOREFRONT_EMAIL_CODE_NOT_SENT' || realRow?.sent !== 0 || realRow?.closedEarly !== true) {
    wrong.push(`a refused email code: ${refused.status} ${refused.body.code}, its row ${JSON.stringify(realRow)}`);
  }
  const firstMailBells = await mailBells();
  await warnIfEmailCodesFailing();
  const rung = await orm.selectDistinct({ link: notifications.link, message: notifications.message }).from(notifications)
    .where(and(ours, gt(notifications.createdAt, sql`now() - interval '5 minutes'`)));
  if (firstMailBells === 0 || await mailBells() !== firstMailBells) wrong.push(`bells for the failing email codes: ${firstMailBells}, then ${await mailBells()}`);
  if (rung.map(b => b.link).join() !== '/site-settings?section=email') wrong.push(`the failing email bell links to ${JSON.stringify(rung.map(b => b.link))}`);
  // the texts are on here, so the bell says that the SMS sign-in still works
  if (!rung.every(b => b.message.includes('ورود با پیامک کار می‌کند'))) wrong.push('the failing email bell did not say the SMS sign-in still works');
  if (await sendingFails() !== true) wrong.push('the email section did not show the failing codes');

  // a newer code that went out clears it
  const sentKey = `fail-${tag}-sent@example.com`;
  emailKeys.push(sentKey);
  await orm.insert(storefrontEmailCodes).values({
    emailKey: sentKey, codeHash: createHash('sha256').update(`mail-code-${tag}-sent`).digest('hex'),
    addressKey: createHash('sha256').update(`mail-visitor-${tag}-sent`).digest('hex'), expiresAt: sql`now() + interval '10 minutes'`, sent: 1,
  });
  if (await sendingFails() !== false) wrong.push('a newer sent email code did not clear the failure');
  await orm.delete(storefrontEmailCodes).where(eq(storefrontEmailCodes.emailKey, sentKey));
  if (await sendingFails() !== true) wrong.push('the failure did not come back without the sent code');

  // a save of the sender's name alone keeps the count; a new sender address (a server may refuse one it does not own)
  // starts it again
  const resave = async (change: Body) => {
    const view = (await ctx.erp.get('/api/storefront/email/settings')).body.data;
    const saved = await ctx.erp.put('/api/storefront/email/settings', {
      enabled: view.enabled, host: view.host, port: view.port, security: view.security, username: view.username, password: '', clearPassword: false,
      fromAddress: view.fromAddress, fromName: view.fromName, version: view.version, ...change,
    });
    if (saved.status !== 200) wrong.push(`an email settings save: ${saved.status} ${JSON.stringify(saved.body)}`);
    return view as { fromAddress: string; fromName: string };
  };
  const before = await resave({ fromName: `پاپیتال ${tag}` });
  if (await sendingFails() !== true) wrong.push('a save of the sender name alone cleared the failing codes');
  await resave({ fromAddress: `other.${tag}@papital-test.example` });
  if (await sendingFails() !== false) wrong.push('a new sender address did not start the count again');
  await resave({ fromAddress: before.fromAddress, fromName: before.fromName });
  await failMails(SMS_FAILURE_PAUSE_COUNT, SMS_FAILURE_PAUSE_VISITORS);
  if (await sendingFails() !== true) wrong.push('failures after a new sender address did not count');

  // a test mail that went out (the manager mended the server) starts a clean slate; later failures count again
  const test = await ctx.erp.post('/api/storefront/email/test', { to: `fail-${tag}-test@example.com` });
  if (test.status !== 200 || test.body.data?.sent !== true || await sendingFails() !== false) wrong.push(`a good test mail: ${test.status} ${JSON.stringify(test.body)}, sendingFails ${await sendingFails()}`);
  await failMails(SMS_FAILURE_PAUSE_COUNT, SMS_FAILURE_PAUSE_VISITORS);
  if (await sendingFails() !== true) wrong.push('failures after a good test mail did not count');
  await ageMailFailures();
  if (await sendingFails() !== false) wrong.push('aged email failures still counted');
  await orm.delete(notifications).where(ours);
}
