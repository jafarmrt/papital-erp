import { and, eq, gt, ne, notInArray, sql, type SQL } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { notifications, storefrontSmsMessages } from '../../db/schema.js';
import { logger } from '../../middleware/logger.js';
import {
  SMS_BUDGET_POOL_TITLES, SMS_DAILY_CAP_HOURS, smsBudgetWarnAt, type SmsBudgetPool,
} from '../../lib/storefront/storefrontSmsRules.js';
import { createNotifications } from '../notifications/notificationCreator.js';
import { permissionHolderUserIdsWith } from '../notifications/notificationRecipients.js';
import { STOREFRONT_BOT_USER } from './storefrontCustomer.js';
import { smsLoginFailing, smsLoginOn } from './storefrontSmsSettings.service.js';
import { emailCodesFailing } from './storefrontEmailSettings.service.js';
import { emailCodesOn } from './storefrontEmailOtp.service.js';

/**
 * v11 phase 8.4a, v12 phase 8b (site review 2.11): the site's budgets of texts. Login codes (`codes`) and order texts
 * (`orders`) each count against their own hourly budget, and a day holds `SMS_DAILY_CAP_HOURS` times it, so filling one
 * (codes asked for strangers' numbers) never stops the other (a real buyer's order texts). Tests and skipped rows are not
 * spent. Once a budget's hour reaches `SMS_BUDGET_WARN_PERCENT` of it, the colleagues who keep the site's settings
 * (`storefront.manage`) get one bell in that hour; it names the budget only, never a phone or a number of a buyer.
 */
export const SMS_BUDGET_NOTIFY_PERMISSION = 'storefront.manage';

/** Texts spent (or being spent) in the last `seconds`: of one budget, or one phone's order texts */
export async function spentSince(tx: DbExecutor, seconds: number, scope: { pool?: SmsBudgetPool; phoneKey?: string } = {}): Promise<number> {
  const conditions: SQL[] = [
    eq(storefrontSmsMessages.isTest, 0), ne(storefrontSmsMessages.status, 'skipped'),
    sql`${storefrontSmsMessages.createdAt} > now() - make_interval(secs => ${seconds})`,
  ];
  if (scope.pool === 'codes') conditions.push(eq(storefrontSmsMessages.kind, 'otp'));
  // v12 phase 12d: «موجود شدن کالا» texts count only against their own cap, never an order's budget or a phone's order texts
  if (scope.pool === 'alerts') conditions.push(eq(storefrontSmsMessages.kind, 'stock_back'));
  else if (scope.pool === 'orders' || scope.phoneKey) conditions.push(notInArray(storefrontSmsMessages.kind, ['otp', 'stock_back']));
  if (scope.phoneKey) conditions.push(eq(storefrontSmsMessages.phoneKey, scope.phoneKey));
  const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(storefrontSmsMessages).where(and(...conditions));
  return count;
}

/** Whether a budget is spent: `hourlyCap` in the last hour, or `hourlyCap × SMS_DAILY_CAP_HOURS` in the last day */
export async function smsBudgetSpent(tx: DbExecutor, hourlyCap: number, pool: SmsBudgetPool): Promise<boolean> {
  return await spentSince(tx, 3600, { pool }) >= hourlyCap || await spentSince(tx, 86_400, { pool }) >= hourlyCap * SMS_DAILY_CAP_HOURS;
}

const warningTitle = (pool: SmsBudgetPool) => `سقف ساعتی ${SMS_BUDGET_POOL_TITLES[pool]} سایت نزدیک است`;

const BUDGET_HINTS: Readonly<Record<SmsBudgetPool, string>> = {
  codes: 'اگر خریداران واقعی‌اند سقف را بالا ببرید؛ وگرنه شاید کسی برای شماره‌های دیگران کد می‌خواهد.',
  orders: 'اگر سفارش‌ها واقعی‌اند سقف را بالا ببرید؛ وگرنه شاید سفارش ساختگی ثبت می‌شود.',
  alerts: 'پیامک‌های «موجود شد خبرم کن» به سقف روزانهٔ خودشان رسیده‌اند؛ باقی خبرها فردا فرستاده می‌شوند.',
};

/**
 * After a text of `pool` was queued: once its hour reaches the warning share of `hourlyCap`, the bell, unless this
 * budget's bell already rang in the last hour. Every read and write is in a savepoint of the caller's transaction, so a
 * failed count or notice is logged and never undoes the text (v12 phase 8b review: the reads were outside it, and a
 * failed one aborted the caller's transaction).
 */
export async function warnIfBudgetNearlySpent(tx: DbExecutor, hourlyCap: number, pool: SmsBudgetPool): Promise<void> {
  try {
    await tx.transaction(async (sp) => {
      if (await spentSince(sp, 3600, { pool }) < smsBudgetWarnAt(hourlyCap)) return;
      const title = warningTitle(pool);
      const [rang] = await sp.select({ id: notifications.id }).from(notifications)
        .where(and(eq(notifications.senderName, STOREFRONT_BOT_USER), eq(notifications.title, title), gt(notifications.createdAt, sql`now() - interval '1 hour'`)))
        .limit(1);
      if (rang) return;
      const recipients = await permissionHolderUserIdsWith(sp, SMS_BUDGET_NOTIFY_PERMISSION);
      await createNotifications(sp, recipients.map(userId => ({
        userId, category: 'site_sms' as const, type: 'system', senderName: STOREFRONT_BOT_USER, title,
        message: `دست‌کم ${smsBudgetWarnAt(hourlyCap).toLocaleString('fa-IR')} پیامک از سقف ${hourlyCap.toLocaleString('fa-IR')} در این ساعت رفته است. ${BUDGET_HINTS[pool]}`,
        link: '/site-settings?section=sms',
      })));
    });
  } catch (err) {
    logger.error({ message: 'Error warning colleagues of the site SMS budget', pool, error: err });
  }
}

/**
 * v12 phase 8e3 review: «حالت بی پیامک» came on by itself (the latest login texts all failed, from several visitors): the
 * holders of `storefront.manage` get one bell an hour, as for the budgets, so a pause is never seen only on the settings
 * screen. Like the budget bell it never undoes or blocks what the buyer asked.
 */
export async function warnIfSmsLoginPaused(): Promise<void> {
  try {
    await orm.transaction(async (sp) => {
      if (!(await smsLoginFailing(sp))) return;
      const title = 'پیامک‌های ورود سایت فرستاده نمی‌شوند';
      // two failures at once ring one bell: the check and the bell wait for each other
      await sp.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${title}))`);
      const [rang] = await sp.select({ id: notifications.id }).from(notifications)
        .where(and(eq(notifications.senderName, STOREFRONT_BOT_USER), eq(notifications.title, title), gt(notifications.createdAt, sql`now() - interval '1 hour'`)))
        .limit(1);
      if (rang) return;
      const recipients = await permissionHolderUserIdsWith(sp, SMS_BUDGET_NOTIFY_PERMISSION);
      const emailOn = await emailCodesOn(sp);
      await createNotifications(sp, recipients.map(userId => ({
        userId, category: 'site_sms' as const, type: 'system', senderName: STOREFRONT_BOT_USER, title,
        message: emailOn
          ? 'چند پیامک ورود پیاپی فرستاده نشد؛ سایت تا رفع آن ورود و خرید را با ایمیل پیش می‌برد. سرویس پیامک را بررسی کنید.'
          : 'چند پیامک ورود پیاپی فرستاده نشد و ایمیل سایت روشن نیست، پس خریداران اکنون کد نمی‌گیرند. سرویس پیامک را بررسی کنید.',
        link: '/site-settings?section=sms',
      })));
    });
  } catch (err) {
    logger.error({ message: 'Error warning colleagues of the paused site SMS login', error: err });
  }
}

/**
 * v12 phase 10 (launch pack, TD-1395): the site's email codes are not going out (`emailCodesFailing`). The holders of
 * `storefront.manage` get one bell an hour, as for the paused texts. In «حالت بی پیامک» (the texts off, paused or
 * failing) this is the case that matters most: then no buyer gets a code, so a guest order and an account by phone are
 * refused, and the bell says so. Like the other bells it never undoes or blocks what the buyer asked.
 */
export async function warnIfEmailCodesFailing(): Promise<void> {
  try {
    await orm.transaction(async (sp) => {
      if (!(await emailCodesFailing(sp))) return;
      const title = 'ایمیل‌های کد سایت فرستاده نمی‌شوند';
      // during an outage the sends time out together: the check and the bell wait for each other, so one bell rings
      await sp.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${title}))`);
      const [rang] = await sp.select({ id: notifications.id }).from(notifications)
        .where(and(eq(notifications.senderName, STOREFRONT_BOT_USER), eq(notifications.title, title), gt(notifications.createdAt, sql`now() - interval '1 hour'`)))
        .limit(1);
      if (rang) return;
      const recipients = await permissionHolderUserIdsWith(sp, SMS_BUDGET_NOTIFY_PERMISSION);
      const smsOn = await smsLoginOn(sp);
      await createNotifications(sp, recipients.map(userId => ({
        userId, category: 'site_sms' as const, type: 'system', senderName: STOREFRONT_BOT_USER, title,
        message: smsOn
          ? 'چند کد ایمیلی پیاپی فرستاده نشد. ورود با پیامک کار می‌کند، ولی خریدارانی که با ایمیل وارد می‌شوند کد نمی‌گیرند. تنظیمات ایمیل سایت را بررسی کنید.'
          : 'چند کد ایمیلی پیاپی فرستاده نشد و سایت بی پیامک کار می‌کند، پس خریداران اکنون هیچ کدی نمی‌گیرند و خرید مهمان و ساختن حساب ممکن نیست. تنظیمات ایمیل سایت را بررسی کنید.',
        link: '/site-settings?section=email',
      })));
    });
  } catch (err) {
    logger.error({ message: 'Error warning colleagues of the failing site email codes', error: err });
  }
}
