import { createHash } from 'crypto';
import type request from 'supertest';
import { and, eq, gt, like, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { notifications, storefrontEmailCodes } from '../../db/schema.js';
import { SMS_FAILURE_PAUSE_COUNT, SMS_FAILURE_PAUSE_MINUTES, SMS_FAILURE_PAUSE_VISITORS } from '../../lib/storefront/storefrontSmsRules.js';
import { warnIfEmailCodesFailing } from '../../services/storefront/storefrontSmsBudget.js';

/**
 * v12 phase 10 (launch pack, TD-1395), a step of `reg_storefront_email_orders_v12_p8e` with the site's email on and the
 * texts on: the latest email codes all unsent from several buyers ring one bell to the email section and the section
 * says so; one buyer's unsent codes, a code still being sent, a newer sent code and aged failures say nothing. The codes
 * it adds go in `emailKeys` for the test's clean-up.
 */
export async function failingEmailCodeSteps(ctx: { get: (url: string) => request.Test; tag: string; emailKeys: string[]; wrong: string[] }): Promise<void> {
  const { tag, emailKeys, wrong } = ctx;
  const mailTitle = 'ایمیل‌های کد سایت فرستاده نمی‌شوند';
  const mailBells = async () => (await orm.select({ id: notifications.id }).from(notifications)
    .where(and(eq(notifications.title, mailTitle), gt(notifications.createdAt, sql`now() - interval '5 minutes'`)))).length;
  await orm.delete(notifications).where(eq(notifications.title, mailTitle));
  let failRound = 0;
  const failMails = async (visitors: number) => {
    failRound += 1;
    const keys = Array.from({ length: SMS_FAILURE_PAUSE_COUNT }, (_, i) => `fail-${tag}-${failRound}-${i}@example.com`);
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
  const sendingFails = async () => (await ctx.get('/api/storefront/email/settings')).body.data?.sendingFails;
  await failMails(1);
  await warnIfEmailCodesFailing();
  if (await mailBells() !== 0 || await sendingFails() !== false) wrong.push(`one buyer's unsent email codes: ${await mailBells()} bells, sendingFails ${await sendingFails()}`);
  await ageMailFailures();
  const lastKeys = await failMails(SMS_FAILURE_PAUSE_VISITORS);
  // a code still in its time and unsent is being sent now: it hides the failures behind it
  await orm.update(storefrontEmailCodes).set({ expiresAt: sql`now() + interval '10 minutes'` }).where(eq(storefrontEmailCodes.emailKey, lastKeys[lastKeys.length - 1]));
  if (await sendingFails() !== false) wrong.push('an email code still being sent counted as a failure');
  await orm.update(storefrontEmailCodes).set({ expiresAt: sql`now()` }).where(eq(storefrontEmailCodes.emailKey, lastKeys[lastKeys.length - 1]));
  await warnIfEmailCodesFailing();
  const firstMailBells = await mailBells();
  await warnIfEmailCodesFailing();
  const mailBellLinks = await orm.selectDistinct({ link: notifications.link, message: notifications.message }).from(notifications)
    .where(and(eq(notifications.title, mailTitle), gt(notifications.createdAt, sql`now() - interval '5 minutes'`)));
  if (firstMailBells === 0 || await mailBells() !== firstMailBells) wrong.push(`bells for the failing email codes: ${firstMailBells}, then ${await mailBells()}`);
  if (mailBellLinks.map(b => b.link).join() !== '/site-settings?section=email') wrong.push(`the failing email bell links to ${JSON.stringify(mailBellLinks.map(b => b.link))}`);
  // the texts are on here, so the bell says that the SMS sign-in still works
  if (!mailBellLinks.every(b => b.message.includes('ورود با پیامک کار می‌کند'))) wrong.push('the failing email bell did not say the SMS sign-in still works');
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
  await ageMailFailures();
  if (await sendingFails() !== false) wrong.push('aged email failures still counted');
  await orm.delete(notifications).where(eq(notifications.title, mailTitle));
}
