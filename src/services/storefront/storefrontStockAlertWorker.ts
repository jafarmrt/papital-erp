import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { appSettings, storefrontBuyerAccounts, storefrontSmsMessages, storefrontStockAlerts } from '../../db/schema.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { phoneMatchKey } from '../../lib/search/phoneMatchKey.js';
import { logger } from '../../middleware/logger.js';
import { STOREFRONT_SITE_ORIGIN } from '../../lib/storefront/storefrontBuyerRules.js';
import { normalizeMobile } from '../../lib/storefront/storefrontOrderRules.js';
import { stockStatusOf } from '../../lib/storefront/storefrontRules.js';
import { STOREFRONT_SEO_SETTING_KEYS } from '../../lib/storefront/storefrontSeoContracts.js';
import { httpsSiteOrigin } from '../../lib/storefront/storefrontSeoRules.js';
import { smsParamValue } from '../../lib/storefront/storefrontSmsRules.js';
import {
  STOCK_ALERT_CHECK_MINUTES, STOCK_ALERT_SMS_PER_DAY, STOCK_ALERT_SMS_PER_PHONE_DAY, STOCK_ALERT_WAIT_DAYS,
} from '../../lib/storefront/storefrontStockAlertContracts.js';
import { publicItemsOnSale, type OnSale } from './storefrontCatalog.service.js';
import { sendEmail } from './storefrontEmailClient.js';
import { emailRuntimeSettings, usableServer } from './storefrontEmailSettings.service.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';
import { spentSince } from './storefrontSmsBudget.js';
import { storefrontSellable } from './storefrontStock.js';
import { channelOf, stockAlertWays, type StockAlertWays } from './storefrontStockAlertChannel.js';
import { stockAlertsOn } from './storefrontStockAlertSwitch.js';

/**
 * v12 phase 12d (start plan V12_SITE_NEXT_START_PLAN.md §9.5): the check of «موجود شد خبرم کن», every
 * `STOCK_ALERT_CHECK_MINUTES` minutes while the switch is on and the site is up (nothing runs at boot, `AGENTS.md` §9.2).
 * 1. A request that waited `STOCK_ALERT_WAIT_DAYS` days is `expired`.
 * 2. The sellable stock of the site's warehouse is read for the products on the site with waiting requests (the same
 *    gate by which the site says «موجود»). For each product back («موجود» or «تعداد کم»), each waiting request of an
 *    active account, the oldest first, gets one message by the way that reaches it now (`channelOf`) and is closed: a
 *    text joins the queue of texts (kind `stock_back`, the item's code only), an email this table's own queue. A request
 *    no way reaches waits; so does a text over the day's caps (`STOCK_ALERT_SMS_PER_DAY` for the site, apart from the
 *    order texts' budget, and `STOCK_ALERT_SMS_PER_PHONE_DAY` for a phone): it goes in a later pass.
 * 3. The emails due are sent, a few at a time; one that fails is tried again later, at most `EMAIL_ATTEMPTS_MAX` times.
 * A message says only that the product is back: no count left, nothing held for anyone, no name of a person or amount.
 */
export const EMAIL_ATTEMPTS_MAX = 3;
const EMAIL_RETRY_MINUTES = [15, 60];
const EMAIL_SEND_BATCH = 10;
/** A claimed email is not claimed again for this long (a server stopped mid-send may send it once more, never more) */
const EMAIL_CLAIM_MINUTES = 15;
const CHECK_INTERVAL_MS = STOCK_ALERT_CHECK_MINUTES * 60_000;

/** The address of the site for an email's link: the one written in «جست‌وجو و آمار بازدید», else the main domain */
async function siteOrigin(executor: DbExecutor): Promise<string> {
  const [row] = await executor.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, STOREFRONT_SEO_SETTING_KEYS.siteUrl));
  return httpsSiteOrigin(String(row?.value ?? '')) ?? STOREFRONT_SITE_ORIGIN;
}

/** One product back: each waiting request of an active account gets its message, in the order they were asked */
async function answerProduct(product: OnSale, ways: StockAlertWays): Promise<{ queued: number; smsFull: boolean }> {
  return orm.transaction(async (tx) => {
    const rows = await tx.select({
      id: storefrontStockAlerts.id, phone: storefrontBuyerAccounts.phone, phoneVerifiedAt: storefrontBuyerAccounts.phoneVerifiedAt,
      email: storefrontBuyerAccounts.email,
    }).from(storefrontStockAlerts)
      .innerJoin(storefrontBuyerAccounts, eq(storefrontBuyerAccounts.id, storefrontStockAlerts.accountId))
      .where(and(eq(storefrontStockAlerts.itemId, product.itemId), eq(storefrontStockAlerts.status, 'waiting'), eq(storefrontBuyerAccounts.status, 'active')))
      .orderBy(asc(storefrontStockAlerts.createdAt), asc(storefrontStockAlerts.id))
      .for('update', { of: storefrontStockAlerts, skipLocked: true });
    let queued = 0;
    let smsFull = false;
    for (const row of rows) {
      const channel = channelOf(row, { smsOn: ways.smsOn && !smsFull, emailOn: ways.emailOn });
      if (!channel) continue;
      const now = systemNowUtcIso();
      if (channel === 'sms') {
        const phone = normalizeMobile(row.phone) as string;
        const phoneKey = phoneMatchKey(phone);
        if (await spentSince(tx, 86_400, { pool: 'alerts' }) >= STOCK_ALERT_SMS_PER_DAY) {
          smsFull = true;
          continue;
        }
        if (await spentSince(tx, 86_400, { pool: 'alerts', phoneKey }) >= STOCK_ALERT_SMS_PER_PHONE_DAY) continue;
        const [message] = await tx.insert(storefrontSmsMessages).values({
          kind: 'stock_back', phone, phoneKey, params: JSON.stringify({ PRODUCT: smsParamValue(product.sku) || '-' }),
          status: 'queued', provider: ways.sms.provider,
        }).returning({ id: storefrontSmsMessages.id });
        await tx.update(storefrontStockAlerts).set({
          status: 'sent', channel: 'sms', smsMessageId: message.id, notifiedAt: now, updatedAt: now, version: sql`${storefrontStockAlerts.version} + 1`,
        }).where(eq(storefrontStockAlerts.id, row.id));
      } else {
        await tx.update(storefrontStockAlerts).set({
          status: 'queued', channel: 'email', nextAttemptAt: now, notifiedAt: now, updatedAt: now, version: sql`${storefrontStockAlerts.version} + 1`,
        }).where(eq(storefrontStockAlerts.id, row.id));
      }
      queued++;
    }
    return { queued, smsFull };
  });
}

/** Steps 1 and 2: expires the old requests and answers the products back */
export async function checkStockAlertsOnce(): Promise<{ expired: number; queued: number }> {
  if (!await stockAlertsOn(orm)) return { expired: 0, queued: 0 };
  const settings = await storefrontSettingValues(orm);
  if (!settings.enabled) return { expired: 0, queued: 0 };
  const expired = await orm.update(storefrontStockAlerts)
    .set({ status: 'expired', updatedAt: systemNowUtcIso(), version: sql`${storefrontStockAlerts.version} + 1` })
    .where(and(eq(storefrontStockAlerts.status, 'waiting'), sql`${storefrontStockAlerts.createdAt} < now() - make_interval(days => ${STOCK_ALERT_WAIT_DAYS})`))
    .returning({ id: storefrontStockAlerts.id });
  const asked = await orm.selectDistinct({ itemId: storefrontStockAlerts.itemId }).from(storefrontStockAlerts).where(eq(storefrontStockAlerts.status, 'waiting'));
  if (asked.length === 0) return { expired: expired.length, queued: 0 };
  const askedIds = new Set(asked.map(a => a.itemId));
  const products = (await publicItemsOnSale()).filter(item => askedIds.has(item.itemId));
  if (products.length === 0) return { expired: expired.length, queued: 0 };
  const sellable = await storefrontSellable(orm, products.map(p => p.itemId), settings.warehouseCode);
  const back = products.filter(p => stockStatusOf(sellable.get(p.itemId) ?? 0, settings.lowStockThreshold) !== 'out');
  if (back.length === 0) return { expired: expired.length, queued: 0 };
  const ways = await stockAlertWays(orm);
  if (!ways.smsOn && !ways.emailOn) return { expired: expired.length, queued: 0 };
  let queued = 0;
  let smsFull = false;
  for (const product of back) {
    const answered = await answerProduct(product, { ...ways, smsOn: ways.smsOn && !smsFull });
    queued += answered.queued;
    smsFull ||= answered.smsFull;
  }
  return { expired: expired.length, queued };
}

const emailText = (name: string, link: string) => [
  'سلام،',
  '',
  `«${name}» که خواسته بودید وقتی موجود شد خبرتان کنیم، اکنون در پاپیتال موجود است:`,
  link,
  '',
  'این پیام را یک بار و چون در سایت «موجود شد خبرم کن» را زده بودید می‌گیرید.',
  'پاپیتال',
].join('\n');

/** Step 3: the emails due, a few at a time, each claimed before it is sent */
export async function sendDueStockEmailsOnce(): Promise<{ sent: number; failed: number }> {
  const settings = await emailRuntimeSettings(orm);
  const server = settings.enabled ? usableServer(settings) : null;
  // while the site's email is off, queued emails wait (a request is never answered twice)
  if (!server) return { sent: 0, failed: 0 };
  const claimed = await orm.transaction(async (tx) => {
    const due = await tx.select({ id: storefrontStockAlerts.id }).from(storefrontStockAlerts)
      .where(and(eq(storefrontStockAlerts.status, 'queued'), eq(storefrontStockAlerts.channel, 'email'), lte(storefrontStockAlerts.nextAttemptAt, sql`now()`)))
      .orderBy(asc(storefrontStockAlerts.nextAttemptAt), asc(storefrontStockAlerts.id)).limit(EMAIL_SEND_BATCH).for('update', { skipLocked: true });
    if (due.length === 0) return [];
    return tx.update(storefrontStockAlerts).set({
      attempts: sql`${storefrontStockAlerts.attempts} + 1`, nextAttemptAt: sql`now() + make_interval(mins => ${EMAIL_CLAIM_MINUTES})`, updatedAt: systemNowUtcIso(),
    }).where(inArray(storefrontStockAlerts.id, due.map(d => d.id))).returning({
      id: storefrontStockAlerts.id, accountId: storefrontStockAlerts.accountId, itemId: storefrontStockAlerts.itemId,
      name: storefrontStockAlerts.productName, keptSlug: storefrontStockAlerts.productSlug, attempts: storefrontStockAlerts.attempts,
    });
  });
  if (claimed.length === 0) return { sent: 0, failed: 0 };
  const origin = await siteOrigin(orm);
  const onSite = new Map((await publicItemsOnSale()).map(item => [item.itemId, item]));
  let sent = 0;
  let failed = 0;
  for (const row of claimed.sort((a, b) => a.id - b.id)) {
    try {
      const [account] = await orm.select({ email: storefrontBuyerAccounts.email, status: storefrontBuyerAccounts.status })
        .from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.id, row.accountId));
      const product = onSite.get(row.itemId);
      // the account lost its email or was suspended, or the product left the site since: nothing is sent
      const reason = !account?.email || account.status !== 'active' ? 'حساب خریدار دیگر ایمیل یا دسترسی ندارد' : !product ? 'محصول از سایت برداشته شد' : '';
      const result = reason ? { ok: false as const, error: reason } : await sendEmail(server, {
        to: account.email, subject: `«${product?.name ?? row.name}» در پاپیتال موجود شد`,
        text: emailText(product?.name ?? row.name, `${origin}/p/${encodeURIComponent(product?.slug ?? row.keptSlug)}`),
      });
      const now = systemNowUtcIso();
      if (result.ok) {
        sent++;
        await orm.update(storefrontStockAlerts).set({ status: 'sent', error: '', updatedAt: now, version: sql`${storefrontStockAlerts.version} + 1` })
          .where(eq(storefrontStockAlerts.id, row.id));
      } else {
        failed++;
        const again = !reason && row.attempts < EMAIL_ATTEMPTS_MAX;
        const waitMinutes = EMAIL_RETRY_MINUTES[Math.min(row.attempts, EMAIL_RETRY_MINUTES.length) - 1] ?? 60;
        await orm.update(storefrontStockAlerts).set({
          status: again ? 'queued' : 'failed', error: result.error.slice(0, 300), updatedAt: now, version: sql`${storefrontStockAlerts.version} + 1`,
          ...(again ? { nextAttemptAt: sql`now() + make_interval(mins => ${waitMinutes})` } : {}),
        }).where(eq(storefrontStockAlerts.id, row.id));
      }
    } catch (err) {
      failed++;
      logger.warn({ message: `[Storefront] stock alert email ${row.id} could not be recorded`, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { sent, failed };
}

/** The check `server.ts` starts and stops; a pass still running skips the next tick */
export class StorefrontStockAlertWorker {
  private static timer: ReturnType<typeof setInterval> | null = null;
  private static running = false;

  static async runOnce(): Promise<void> {
    const checked = await checkStockAlertsOnce();
    const mailed = await sendDueStockEmailsOnce();
    if (checked.expired || checked.queued || mailed.sent || mailed.failed) {
      logger.info(`[Storefront] stock alerts: ${checked.expired} expired, ${checked.queued} answered, ${mailed.sent} emails sent, ${mailed.failed} not sent`);
    }
  }

  static start(intervalMs: number = CHECK_INTERVAL_MS): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      void this.runOnce()
        .catch(err => logger.warn({ message: '[Storefront] stock alert check failed', error: err instanceof Error ? err.message : String(err) }))
        .finally(() => { this.running = false; });
    }, intervalMs);
    this.timer.unref?.();
  }

  static stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
