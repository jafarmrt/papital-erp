import { and, asc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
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
import { SMS_QUEUED_MAX_HOURS, smsParamValue } from '../../lib/storefront/storefrontSmsRules.js';
import {
  STOCK_ALERTS_WAITING_MAX, STOCK_ALERT_CHECK_MINUTES, STOCK_ALERT_SMS_PER_DAY, STOCK_ALERT_SMS_PER_PHONE_DAY, STOCK_ALERT_WAIT_DAYS, maskedEmail,
} from '../../lib/storefront/storefrontStockAlertContracts.js';
import { publicItemsOnSale, type OnSale } from './storefrontCatalog.service.js';
import { sendEmail } from './storefrontEmailClient.js';
import { lockAccountRequests } from './storefrontStockAlertAccounts.js';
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
 * 3. The emails due are sent, a batch at a time, while the switch, the site and its orders are on; one that fails for a
 *    passing reason is tried again later, at most `EMAIL_ATTEMPTS_MAX` times; one whose product is out of stock again
 *    waits again; a refused one, one whose product is gone, or one that waited a day is `failed` with the reason.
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

/**
 * The products back: every waiting request of an active account on them gets its message, the oldest request first
 * over all of them (so the day's texts go in the order they were asked). A text over a cap is not turned into an email:
 * that request waits for a later pass, as the others after it on the same cap do.
 */
async function answerProducts(back: readonly OnSale[], ways: StockAlertWays): Promise<number> {
  const byItem = new Map(back.map(product => [product.itemId, product]));
  return orm.transaction(async (tx) => {
    // one pass at a time counts and spends the day's texts (two servers overlapping in a deploy never pass a cap together)
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('storefront-stock-alerts:answer'))`);
    const rows = await tx.select({
      id: storefrontStockAlerts.id, itemId: storefrontStockAlerts.itemId, phone: storefrontBuyerAccounts.phone,
      phoneVerifiedAt: storefrontBuyerAccounts.phoneVerifiedAt, email: storefrontBuyerAccounts.email,
    }).from(storefrontStockAlerts)
      .innerJoin(storefrontBuyerAccounts, eq(storefrontBuyerAccounts.id, storefrontStockAlerts.accountId))
      .where(and(
        inArray(storefrontStockAlerts.itemId, [...byItem.keys()]), eq(storefrontStockAlerts.status, 'waiting'), eq(storefrontStockAlerts.buyerHidden, 0),
        eq(storefrontBuyerAccounts.status, 'active'),
      ))
      .orderBy(asc(storefrontStockAlerts.createdAt), asc(storefrontStockAlerts.id))
      .for('update', { of: storefrontStockAlerts, skipLocked: true });
    let queued = 0;
    let siteFull = false;
    for (const row of rows) {
      const product = byItem.get(row.itemId) as OnSale;
      const channel = channelOf(row, ways);
      if (!channel) continue;
      const now = systemNowUtcIso();
      if (channel === 'sms') {
        if (siteFull) continue;
        const phone = normalizeMobile(row.phone) as string;
        const phoneKey = phoneMatchKey(phone);
        if (await spentSince(tx, 86_400, { pool: 'alerts' }) >= STOCK_ALERT_SMS_PER_DAY) {
          siteFull = true;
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
    return queued;
  });
}

/** Steps 1 and 2: expires the old requests and answers the products back */
export async function checkStockAlertsOnce(): Promise<{ expired: number; queued: number }> {
  if (!await stockAlertsOn(orm)) return { expired: 0, queued: 0 };
  const settings = await storefrontSettingValues(orm);
  // while the site takes no orders the buyer's list and «لغو» are closed: nothing is answered (it waits for them)
  if (!settings.enabled || !settings.ordersEnabled) return { expired: 0, queued: 0 };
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
  return { expired: expired.length, queued: await answerProducts(back, ways) };
}

const emailText = (name: string, link: string) => [
  'سلام،',
  '',
  `«${name}» که خواسته بودید وقتی موجود شد خبرتان کنیم، اکنون در پاپیتال موجود است:`,
  link,
  '',
  'این پیام را تنها یک بار می‌گیرید، چون در سایت «موجود شد خبرم کن» را زده بودید.',
  'پاپیتال',
].join('\n');

/** Emails a pass may send for this long, a batch at a time (round 2: one batch a pass was 1,440 a day at most) */
const EMAIL_PASS_MS = 4 * 60_000;

type ShopValues = Awaited<ReturnType<typeof storefrontSettingValues>>;
type EmailServer = NonNullable<ReturnType<typeof usableServer>>;
type ClaimedEmail = { id: number; accountId: number; itemId: number; name: string; keptSlug: string; attempts: number; buyerHidden: number };

const bumped = () => sql`${storefrontStockAlerts.version} + 1`;

/** Up to `EMAIL_SEND_BATCH` emails due, each claimed (its try counted) before it is sent */
async function claimDueEmails(): Promise<ClaimedEmail[]> {
  return orm.transaction(async (tx) => {
    const due = await tx.select({ id: storefrontStockAlerts.id }).from(storefrontStockAlerts)
      .where(and(eq(storefrontStockAlerts.status, 'queued'), eq(storefrontStockAlerts.channel, 'email'), lt(storefrontStockAlerts.attempts, EMAIL_ATTEMPTS_MAX), lte(storefrontStockAlerts.nextAttemptAt, sql`now()`)))
      .orderBy(asc(storefrontStockAlerts.nextAttemptAt), asc(storefrontStockAlerts.id)).limit(EMAIL_SEND_BATCH).for('update', { skipLocked: true });
    if (due.length === 0) return [];
    return tx.update(storefrontStockAlerts).set({
      attempts: sql`${storefrontStockAlerts.attempts} + 1`, nextAttemptAt: sql`now() + make_interval(mins => ${EMAIL_CLAIM_MINUTES})`, updatedAt: systemNowUtcIso(),
    }).where(inArray(storefrontStockAlerts.id, due.map(d => d.id))).returning({
      id: storefrontStockAlerts.id, accountId: storefrontStockAlerts.accountId, itemId: storefrontStockAlerts.itemId,
      name: storefrontStockAlerts.productName, keptSlug: storefrontStockAlerts.productSlug, attempts: storefrontStockAlerts.attempts,
      buyerHidden: storefrontStockAlerts.buyerHidden,
    });
  });
}

/**
 * Round 2: a queued email whose product is out of stock again waits again, so the buyer still hears when it is back.
 * Under the account's locks, as a request of the buyer is (`lockAccountRequests`), so a request or a takeover cannot
 * change what is read here before it is written. Answers '' once it waits, else why it is closed (round 4): the request
 * is an earlier holder's (a takeover since the batch was claimed), the buyer asked for it anew meanwhile (one waiting
 * request an account and item), or the buyer's waiting requests are full.
 */
async function waitAgain(row: ClaimedEmail, now: string): Promise<string> {
  return orm.transaction(async (tx) => {
    await lockAccountRequests(tx, row.accountId);
    const [self] = await tx.select({ status: storefrontStockAlerts.status, hidden: storefrontStockAlerts.buyerHidden })
      .from(storefrontStockAlerts).where(eq(storefrontStockAlerts.id, row.id));
    if (self?.status !== 'queued' || self.hidden) return 'حساب به دارندهٔ شمارهٔ همراه رسید';
    const waiting = await tx.select({ itemId: storefrontStockAlerts.itemId, hidden: storefrontStockAlerts.buyerHidden }).from(storefrontStockAlerts)
      .where(and(eq(storefrontStockAlerts.accountId, row.accountId), eq(storefrontStockAlerts.status, 'waiting')));
    if (waiting.some(other => other.itemId === row.itemId)) return 'کالا پیش از فرستادن دوباره ناموجود شد؛ خریدار دوباره درخواست داده است';
    if (waiting.filter(other => !other.hidden).length >= STOCK_ALERTS_WAITING_MAX) return 'کالا پیش از فرستادن دوباره ناموجود شد و درخواست‌های منتظر خریدار پر بود';
    await tx.update(storefrontStockAlerts).set({
      status: 'waiting', channel: '', attempts: 0, error: '', notifiedAt: null, nextAttemptAt: sql`now()`, updatedAt: now, version: bumped(),
    }).where(eq(storefrontStockAlerts.id, row.id));
    return '';
  });
}

/** Round 4: a claimed email not tried because the shop's own side failed: its try is given back, and it waits */
async function giveBack(row: ClaimedEmail, error: string): Promise<void> {
  await orm.update(storefrontStockAlerts).set({
    attempts: sql`greatest(${storefrontStockAlerts.attempts} - 1, 0)`, nextAttemptAt: sql`now() + make_interval(mins => ${EMAIL_CLAIM_MINUTES})`,
    error: error.slice(0, 300), updatedAt: systemNowUtcIso(), version: bumped(),
  }).where(and(eq(storefrontStockAlerts.id, row.id), eq(storefrontStockAlerts.status, 'queued')));
}

/**
 * One batch: each email sent, or why not recorded on its row. A failure of the shop's own side (its server or settings,
 * `shopSide`) ends the pass: the rest of the batch get their try back and wait, and so does that email when it cannot
 * have gone (`nothingSent`), so a wrong setting never spends every queued email's tries (the day's limit still closes
 * them); an email that may have gone keeps its try counted, so it is never sent more than `EMAIL_ATTEMPTS_MAX` times.
 */
async function sendBatch(claimed: ClaimedEmail[], server: EmailServer, shop: ShopValues, origin: string): Promise<{ sent: number; failed: number; stop: boolean }> {
  const onSite = new Map((await publicItemsOnSale()).map(item => [item.itemId, item]));
  // a product out of stock again since it was queued is not announced as back
  const sellable = await storefrontSellable(orm, [...new Set(claimed.map(row => row.itemId))], shop.warehouseCode);
  const outAgain = (itemId: number) => stockStatusOf(sellable.get(itemId) ?? 0, shop.lowStockThreshold) === 'out';
  let sent = 0;
  let failed = 0;
  let stopped = '';
  for (const row of claimed.sort((a, b) => a.id - b.id)) {
    let mailedTo = '';
    let counted = false;
    try {
      if (stopped) {
        await giveBack(row, stopped);
        continue;
      }
      const [account] = await orm.select({ email: storefrontBuyerAccounts.email, status: storefrontBuyerAccounts.status })
        .from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.id, row.accountId));
      const product = onSite.get(row.itemId);
      // the account changed hands, lost its email or was suspended, or the product left the site since: nothing is sent
      let refusal = row.buyerHidden ? 'حساب به دارندهٔ شمارهٔ همراه رسید'
        : !account?.email || account.status !== 'active' ? 'حساب خریدار دیگر ایمیل یا دسترسی ندارد'
          : !product ? 'محصول از سایت برداشته شد' : '';
      const now = systemNowUtcIso();
      if (!refusal && outAgain(row.itemId)) {
        refusal = await waitAgain(row, now);
        if (!refusal) continue;
      }
      const result = refusal ? { ok: false as const, error: refusal } : await sendEmail(server, {
        to: account.email, subject: `«${product?.name ?? row.name}» در پاپیتال موجود شد`,
        text: emailText(product?.name ?? row.name, `${origin}/p/${encodeURIComponent(product?.slug ?? row.keptSlug)}`),
      });
      if (result.ok) {
        sent++;
        mailedTo = maskedEmail(account.email);
        await orm.update(storefrontStockAlerts).set({ status: 'sent', error: '', sentTo: mailedTo, notifiedAt: now, updatedAt: now, version: bumped() })
          .where(eq(storefrontStockAlerts.id, row.id));
      } else if (!refusal && 'nothingSent' in result && result.shopSide && result.nothingSent) {
        // the shop's side failed before the message was handed over: its try is given back, with the batch's rest
        failed++;
        counted = true;
        stopped = result.error;
        await giveBack(row, result.error);
      } else {
        failed++;
        counted = true;
        // round 5: a connection lost on the shop's side may come after the message went: its try counts, and the pass
        // stops (the batch's rest get theirs back)
        if (!refusal && 'shopSide' in result && result.shopSide) stopped = result.error;
        const again = !refusal && ('retryable' in result ? result.retryable !== false : true) && row.attempts < EMAIL_ATTEMPTS_MAX;
        const waitMinutes = EMAIL_RETRY_MINUTES[Math.min(row.attempts, EMAIL_RETRY_MINUTES.length) - 1] ?? 60;
        await orm.update(storefrontStockAlerts).set({
          status: again ? 'queued' : 'failed', error: result.error.slice(0, 300), updatedAt: now, version: bumped(),
          ...(again ? { nextAttemptAt: sql`now() + make_interval(mins => ${waitMinutes})` } : {}),
        }).where(eq(storefrontStockAlerts.id, row.id));
      }
    } catch (err) {
      logger.warn({ message: `[Storefront] stock alert email ${row.id} could not be recorded`, error: err instanceof Error ? err.message : String(err) });
      // round 2: an email that went out is never sent again because its row could not take what it was sent to
      if (mailedTo) {
        await orm.update(storefrontStockAlerts).set({ status: 'sent', error: '', updatedAt: systemNowUtcIso(), version: bumped() })
          .where(eq(storefrontStockAlerts.id, row.id))
          .catch(() => logger.warn({ message: `[Storefront] stock alert email ${row.id} was sent but stays claimed` }));
      } else if (!counted) failed++;
    }
  }
  return { sent, failed, stop: Boolean(stopped) };
}

/**
 * Whether queued emails may go now, and by which server: the switch, the site, its orders and its email on (round 3:
 * asked again before every batch, so turning one off stops a pass within a batch)
 */
async function emailsMayGo(): Promise<{ shop: ShopValues; server: EmailServer } | null> {
  if (!await stockAlertsOn(orm)) return null;
  const shop = await storefrontSettingValues(orm);
  if (!shop.enabled || !shop.ordersEnabled) return null;
  const settings = await emailRuntimeSettings(orm);
  const server = settings.enabled ? usableServer(settings) : null;
  return server ? { shop, server } : null;
}

/** Step 3: the emails due, a batch at a time for up to `EMAIL_PASS_MS` */
export async function sendDueStockEmailsOnce(passMs: number = EMAIL_PASS_MS): Promise<{ sent: number; failed: number }> {
  const total = { sent: 0, failed: 0 };
  // while the switch, the site, its orders or its email are off, queued emails wait (a request is never answered twice)
  if (!await stockAlertsOn(orm)) return total;
  const shopNow = await storefrontSettingValues(orm);
  if (!shopNow.enabled || !shopNow.ordersEnabled) return total;
  // an email that waited a day (the site's email was off a while) is no news any more, as for the texts
  await orm.update(storefrontStockAlerts)
    .set({ status: 'failed', error: 'پیام بیش از یک روز در صف ماند', updatedAt: systemNowUtcIso(), version: bumped() })
    .where(and(eq(storefrontStockAlerts.status, 'queued'), eq(storefrontStockAlerts.channel, 'email'), sql`${storefrontStockAlerts.notifiedAt} < now() - make_interval(hours => ${SMS_QUEUED_MAX_HOURS})`));
  let may = await emailsMayGo();
  if (!may) return total;
  // a row claimed its most times and never recorded (a send whose outcome was lost) is closed, never sent again and again
  await orm.update(storefrontStockAlerts)
    .set({ status: 'failed', error: 'وضعیت ارسال نامعلوم است (سرور میان ارسال بازایستاد)', updatedAt: systemNowUtcIso(), version: bumped() })
    .where(and(eq(storefrontStockAlerts.status, 'queued'), eq(storefrontStockAlerts.channel, 'email'), gte(storefrontStockAlerts.attempts, EMAIL_ATTEMPTS_MAX), lte(storefrontStockAlerts.nextAttemptAt, sql`now()`)));
  const origin = await siteOrigin(orm);
  const until = Date.now() + passMs;
  while (may) {
    const claimed = await claimDueEmails();
    if (claimed.length === 0) break;
    const done = await sendBatch(claimed, may.server, may.shop, origin);
    total.sent += done.sent;
    total.failed += done.failed;
    if (done.stop || claimed.length < EMAIL_SEND_BATCH || Date.now() >= until) break;
    may = await emailsMayGo();
  }
  return total;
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
