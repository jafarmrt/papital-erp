import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { items, storefrontBuyerAccounts, storefrontSmsMessages, storefrontStockAlerts } from '../../db/schema.js';
import { maskedMobile } from '../../lib/storefront/storefrontSmsRules.js';
import { maskedEmail, type StockAlertAdminView, type StockAlertStatus } from '../../lib/storefront/storefrontStockAlertContracts.js';
import { stockAlertsOn } from './storefrontStockAlertSwitch.js';

/**
 * v12 phase 12d (start plan §9.5): «خبر موجود شدن» in the ERP, read with `storefront.view`. For each product, how many
 * requests wait (so the shop sees what to make again; no account is named), and the latest messages, each with the phone
 * or the email hidden in part, as the log of texts shows them. A text's outcome is its row in the queue of texts: queued
 * or sending is «در صف», sent «فرستاده شد», failed or not sent «ناموفق» with the reason.
 */
const PRODUCTS_MAX = 100;
const MESSAGES_MAX = 100;

function textOutcome(status: string | null): StockAlertStatus {
  if (status === 'sent') return 'sent';
  if (status === 'queued' || status === 'sending') return 'queued';
  return 'failed';
}

export async function stockAlertAdminView(): Promise<StockAlertAdminView> {
  const products = await orm.select({
    itemId: storefrontStockAlerts.itemId, sku: items.code, name: items.name, waiting: sql<number>`count(*)::int`,
  }).from(storefrontStockAlerts).innerJoin(items, eq(items.id, storefrontStockAlerts.itemId))
    .where(eq(storefrontStockAlerts.status, 'waiting'))
    .groupBy(storefrontStockAlerts.itemId, items.code, items.name)
    .orderBy(desc(sql`count(*)`), items.code).limit(PRODUCTS_MAX);
  const rows = await orm.select({
    id: storefrontStockAlerts.id, sku: items.code, name: items.name, channel: storefrontStockAlerts.channel, status: storefrontStockAlerts.status,
    error: storefrontStockAlerts.error, notifiedAt: storefrontStockAlerts.notifiedAt, email: storefrontBuyerAccounts.email,
    smsPhone: storefrontSmsMessages.phone, smsStatus: storefrontSmsMessages.status, smsError: storefrontSmsMessages.error,
  }).from(storefrontStockAlerts)
    .innerJoin(items, eq(items.id, storefrontStockAlerts.itemId))
    .innerJoin(storefrontBuyerAccounts, eq(storefrontBuyerAccounts.id, storefrontStockAlerts.accountId))
    .leftJoin(storefrontSmsMessages, eq(storefrontSmsMessages.id, storefrontStockAlerts.smsMessageId))
    .where(and(inArray(storefrontStockAlerts.status, ['queued', 'sent', 'failed']), sql`${storefrontStockAlerts.notifiedAt} IS NOT NULL`))
    .orderBy(desc(storefrontStockAlerts.notifiedAt), desc(storefrontStockAlerts.id)).limit(MESSAGES_MAX);
  return {
    enabled: await stockAlertsOn(orm),
    products,
    messages: rows.map((r) => {
      const sms = r.channel === 'sms';
      return {
        id: r.id, sku: r.sku, name: r.name, channel: sms ? 'sms' : 'email',
        to: sms ? maskedMobile(r.smsPhone ?? '') : maskedEmail(r.email),
        // statuses are held to their lists by the tables' CHECK constraints
        status: sms ? textOutcome(r.smsStatus) : r.status as StockAlertStatus,
        error: sms ? r.smsError ?? '' : r.error, notifiedAt: r.notifiedAt,
      };
    }),
  };
}
