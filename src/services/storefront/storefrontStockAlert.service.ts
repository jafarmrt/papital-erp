import { and, desc, eq, or, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { storefrontSmsMessages, storefrontStockAlerts } from '../../db/schema.js';
import { ConflictError, NotFoundError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { stockStatusOf } from '../../lib/storefront/storefrontRules.js';
import { textOutcome } from './storefrontStockAlertChannel.js';
import {
  STOCK_ALERTS_WAITING_MAX, type StockAlertChannel, type StockAlertStatus, type StorefrontStockAlerts, type StorefrontStockAlertWaiting,
} from '../../lib/storefront/storefrontStockAlertContracts.js';
import { publicItemsOnSale } from './storefrontCatalog.service.js';
import { STOREFRONT_BOT_USER } from './storefrontCustomer.js';
import { currentSessionId, requireAccount, signInNeeded, type AccountRecord } from './storefrontBuyerAuth.service.js';
import { lockAccountRequests } from './storefrontStockAlertAccounts.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';
import { storefrontSellable } from './storefrontStock.js';
import { channelOf, stockAlertWays } from './storefrontStockAlertChannel.js';
import { stockAlertsOn } from './storefrontStockAlertSwitch.js';

/**
 * v12 phase 12d (start plan V12_SITE_NEXT_START_PLAN.md §9.5): a buyer account's requests «موجود شد خبرم کن». An account
 * reads, asks and cancels only its own, through its session; while the switch «خبر موجود شدن روی سایت باشد» is off every
 * route is the same 404 (as are all account routes while the site takes no orders). A request is taken only for a product
 * on the site that is out of stock now, and only while a message can reach the account (`channelOf`). One account's
 * requests change one at a time (an advisory lock), so the cap and «one waiting request a product» hold under concurrent
 * taps; the partial unique index is the last guard. A request keeps the name and address the site showed when it was
 * made, so one whose product left the site is listed by them (never by what the ERP calls the item later). Every change
 * writes an audit row naming the account and the item only.
 */
const notFound = () => new NotFoundError('پیدا نشد');

/** How long a request that was answered (sent, failed or expired) stays in the buyer's list */
const SHOWN_AFTER_DAYS = 30;
const LIST_MAX = 60;

async function alertAccount(rawToken: unknown): Promise<AccountRecord> {
  if (!await stockAlertsOn(orm)) throw notFound();
  return requireAccount(rawToken);
}

/**
 * Round 3: the account's requests locked (`lockAccountRequests`), and the session that asked still live: a takeover that
 * ended it meanwhile (the phone's owner signed in) is waited for, and its maker's request is refused (401), never left
 * waiting on the owner's account.
 */
async function lockRequests(tx: DbExecutor, accountId: number, rawToken: unknown): Promise<void> {
  await lockAccountRequests(tx, accountId);
  if (await currentSessionId(tx, rawToken) === 0) throw signInNeeded();
}

type OnSite = ReadonlyMap<number, string>;
const onSiteNow = async (): Promise<OnSite> => new Map((await publicItemsOnSale()).map(item => [item.itemId, item.slug]));

const waitingOf = (accountId: number) => and(eq(storefrontStockAlerts.accountId, accountId), eq(storefrontStockAlerts.status, 'waiting'), eq(storefrontStockAlerts.buyerHidden, 0));

/** The account's waiting requests, each with the address the site names it by now (its own while it is on the site) */
async function waitingRows(executor: DbExecutor, accountId: number, onSite: OnSite) {
  const rows = await executor.select({
    id: storefrontStockAlerts.id, itemId: storefrontStockAlerts.itemId, keptSlug: storefrontStockAlerts.productSlug, askedAt: storefrontStockAlerts.createdAt,
  }).from(storefrontStockAlerts).where(waitingOf(accountId));
  return rows.map(r => ({ ...r, onSite: onSite.has(r.itemId), slug: onSite.get(r.itemId) ?? r.keptSlug }));
}

async function waitingAnswer(executor: DbExecutor, accountId: number, onSite: OnSite, channel: StockAlertChannel): Promise<StorefrontStockAlertWaiting> {
  return { slugs: (await waitingRows(executor, accountId, onSite)).filter(r => r.onSite).map(r => r.slug), channel };
}

async function channelNow(account: AccountRecord): Promise<StockAlertChannel> {
  return channelOf(account, await stockAlertWays(orm));
}

/** `GET /account/stock-alerts`: the waiting requests, and the ones answered in the last days, the newest first */
export async function myStockAlerts(rawToken: unknown): Promise<StorefrontStockAlerts> {
  const account = await alertAccount(rawToken);
  const onSite = await onSiteNow();
  const rows = await orm.select({
    itemId: storefrontStockAlerts.itemId, name: storefrontStockAlerts.productName, keptSlug: storefrontStockAlerts.productSlug,
    status: storefrontStockAlerts.status, channel: storefrontStockAlerts.channel, textStatus: storefrontSmsMessages.status, askedAt: storefrontStockAlerts.createdAt,
  }).from(storefrontStockAlerts)
    .leftJoin(storefrontSmsMessages, eq(storefrontSmsMessages.id, storefrontStockAlerts.smsMessageId))
    .where(and(eq(storefrontStockAlerts.accountId, account.id), eq(storefrontStockAlerts.buyerHidden, 0), or(
      eq(storefrontStockAlerts.status, 'waiting'),
      and(sql`${storefrontStockAlerts.status} <> 'cancelled'`, sql`${storefrontStockAlerts.updatedAt} > now() - make_interval(days => ${SHOWN_AFTER_DAYS})`),
    )))
    .orderBy(desc(storefrontStockAlerts.createdAt), desc(storefrontStockAlerts.id)).limit(LIST_MAX);
  return {
    data: rows.map(r => ({
      slug: onSite.get(r.itemId) ?? r.keptSlug, name: r.name, status: r.channel === 'sms' ? textOutcome(r.textStatus) : r.status as StockAlertStatus, askedAt: r.askedAt, onSite: onSite.has(r.itemId),
    })),
    channel: await channelNow(account),
    max: STOCK_ALERTS_WAITING_MAX,
  };
}

/** `GET /account/stock-alerts/waiting`: only the addresses of the products on the site the buyer waits for, and the way */
export async function myWaitingStockAlerts(rawToken: unknown): Promise<StorefrontStockAlertWaiting> {
  const account = await alertAccount(rawToken);
  return waitingAnswer(orm, account.id, await onSiteNow(), await channelNow(account));
}

/** `POST /account/stock-alerts/:slug`: asks to hear once when this product, on the site and out of stock now, is back */
export async function askStockAlert(rawToken: unknown, slug: string): Promise<StorefrontStockAlertWaiting> {
  const account = await alertAccount(rawToken);
  const onSale = await publicItemsOnSale();
  const product = onSale.find(item => item.slug === slug);
  if (!product) throw new NotFoundError('این محصول روی سایت نیست.', undefined, 'STOREFRONT_STOCK_ALERT_PRODUCT_NOT_FOUND');
  const channel = await channelNow(account);
  if (!channel) {
    throw new ConflictError('اکنون راهی برای فرستادن خبر به شما نیست؛ شمارهٔ همراه یا ایمیل خود را در «حساب من» تأیید کنید.', undefined, 'STOREFRONT_STOCK_ALERT_NO_CHANNEL');
  }
  const settings = await storefrontSettingValues(orm);
  const sellable = await storefrontSellable(orm, [product.itemId], settings.warehouseCode);
  if (stockStatusOf(sellable.get(product.itemId) ?? 0, settings.lowStockThreshold) !== 'out') {
    throw new ConflictError('این محصول اکنون موجود است و می‌توانید آن را بخرید.', undefined, 'STOREFRONT_STOCK_ALERT_IN_STOCK');
  }
  const onSite: OnSite = new Map(onSale.map(item => [item.itemId, item.slug]));
  return orm.transaction(async (tx) => {
    await lockRequests(tx, account.id, rawToken);
    const waiting = await tx.select({ itemId: storefrontStockAlerts.itemId }).from(storefrontStockAlerts).where(waitingOf(account.id));
    if (!waiting.some(r => r.itemId === product.itemId)) {
      if (waiting.length >= STOCK_ALERTS_WAITING_MAX) {
        throw new ConflictError(`حداکثر ${STOCK_ALERTS_WAITING_MAX.toLocaleString('fa-IR')} درخواست «موجود شد خبرم کن» می‌ماند؛ یکی را در «حساب من» لغو کنید و دوباره امتحان کنید.`, undefined, 'STOREFRONT_STOCK_ALERTS_FULL');
      }
      const [created] = await tx.insert(storefrontStockAlerts)
        .values({ accountId: account.id, itemId: product.itemId, productName: product.name.slice(0, 200), productSlug: product.slug })
        .returning({ id: storefrontStockAlerts.id });
      await logActivity({
        tx, username: STOREFRONT_BOT_USER, action: 'CREATE', entity: 'خبر موجود شدن سایت', entityId: created.id,
        description: 'خریدار سایت خواست وقتی کالایی موجود شد خبرش کنند', details: { after: { accountId: account.id, itemId: product.itemId } },
      });
    }
    return waitingAnswer(tx, account.id, onSite, channel);
  });
}

/**
 * `DELETE /account/stock-alerts/:slug`: cancels a waiting request; one not waiting changes nothing. Without `askedAt`, the
 * product on the site by its address today (the product page's «لغو»); with it, the one gone from the site that had this
 * address and was asked for then (its «لغو» in the list), never a product on the site given that address since.
 */
export async function cancelStockAlert(rawToken: unknown, slug: string, askedAt?: string): Promise<StorefrontStockAlertWaiting> {
  const account = await alertAccount(rawToken);
  const onSite = await onSiteNow();
  const channel = await channelNow(account);
  return orm.transaction(async (tx) => {
    await lockRequests(tx, account.id, rawToken);
    const rows = await waitingRows(tx, account.id, onSite);
    const row = askedAt === undefined
      ? rows.find(r => r.onSite && r.slug === slug)
      : rows.find(r => !r.onSite && r.keptSlug === slug && r.askedAt === askedAt);
    if (row) {
      // the check may have answered it meanwhile (it waits for no list's lock): then nothing changes and nothing is logged
      const [cancelled] = await tx.update(storefrontStockAlerts)
        .set({ status: 'cancelled', updatedAt: systemNowUtcIso(), version: sql`${storefrontStockAlerts.version} + 1` })
        .where(and(eq(storefrontStockAlerts.id, row.id), eq(storefrontStockAlerts.status, 'waiting')))
        .returning({ id: storefrontStockAlerts.id });
      if (cancelled) await logActivity({
        tx, username: STOREFRONT_BOT_USER, action: 'UPDATE', entity: 'خبر موجود شدن سایت', entityId: row.id,
        description: 'خریدار سایت درخواست «موجود شد خبرم کن» را لغو کرد', details: { before: { accountId: account.id, itemId: row.itemId, status: 'waiting' }, after: { status: 'cancelled' } },
      });
    }
    return waitingAnswer(tx, account.id, onSite, channel);
  });
}
