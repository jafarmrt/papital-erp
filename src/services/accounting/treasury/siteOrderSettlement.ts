import { and, eq, inArray, notExists, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { storefrontOrders } from '../../../db/schema.js';
import { ConflictError } from '../../../errors/customErrors.js';
import { fin, type DecimalValue } from '../../../lib/financialDecimal.js';

export const SETTLEMENT_SITE_ORDER_OPEN = 'SETTLEMENT_SITE_ORDER_OPEN';

/**
 * The open statuses of a site order (OPEN_ORDER_STATUSES of src/lib/storefront/storefrontOrderRules.ts, which the treasury
 * package may not import, scripts/ratchets/PACKAGE_MAP.txt); siteOrderLock.test.ts keeps the lists equal.
 */
export const TREASURY_SITE_ORDER_OPEN_STATUSES = ['awaiting_payment', 'payment_submitted', 'awaiting_approval'] as const;

/**
 * v12 phase 10 (launch pack, TD-1393): the proforma of an open site order (waiting for payment, a receipt under review or
 * an on-account approval) takes no new receipt, payment or cheque from the treasury: the site's own payment confirmation
 * posts the buyer's money and finalizes it, and money put on it by hand made the order's proforma impossible to void at
 * its expiry or cancel (`DOCUMENT_HAS_TREASURY_ROWS`) while the buyer could still pay the whole sum again. The site's
 * confirmation moves the order out of the open statuses first, in the same transaction, so it passes. A part this source
 * already put on it (an old link, before this guard) may stay or shrink, never grow. A read of the storefront's table by
 * its unique `document_id` (package 1 schema, read only, AGENTS.md §2.14), under the caller's document lock.
 */
export async function assertNoOpenSiteOrderSettlement(
  tx: DbExecutor,
  part: { documentId: number; amount: DecimalValue },
  keptAmount: DecimalValue | undefined,
): Promise<void> {
  if (keptAmount !== undefined && fin(part.amount).lessThanOrEqual(keptAmount)) return;
  const [open] = await tx.select({ orderNumber: storefrontOrders.orderNumber, status: storefrontOrders.status }).from(storefrontOrders)
    .where(and(eq(storefrontOrders.documentId, part.documentId), inArray(storefrontOrders.status, [...TREASURY_SITE_ORDER_OPEN_STATUSES]))).limit(1);
  if (!open) return;
  const head = `این پیش‌فاکتور مال سفارش سایت ${open.orderNumber} است و تا سفارش باز است دریافت، پرداخت یا چکی روی آن نمی‌نشیند.`;
  throw new ConflictError(
    open.status === 'awaiting_approval'
      // an on-account order: once approved its proforma is the invoice and its money is received as for any invoice (a
      // colleague's buyer: on the colleague's running account, which settles that invoice at its finalize)
      ? `${head} اول سفارش را در «سفارش‌های سایت» «به حساب» تأیید کنید؛ پس از آن دریافتش را مانند دریافت هر فاکتور دیگر ثبت کنید (برای خریدارِ وصل به همکار، با کاربرد «حساب جاری همکار»).`
      // a card-to-card order: its own confirmation posts the buyer's receipt and finalizes it
      : `${head} پول خریدار را با «تأیید پرداخت» رسیدش در «سفارش‌های سایت» بگیرید؛ اگر خریدار جای دیگری پرداخته است، سفارش را لغو کنید و فروش را در ERP با فاکتور خودش ثبت کنید.`,
    { documentId: part.documentId, orderNumber: open.orderNumber }, SETTLEMENT_SITE_ORDER_OPEN,
  );
}

/** A query condition: the document in `documentId` is not the proforma of an open site order (the pickers and the import) */
export function notOpenSiteOrderDocument(documentId: AnyColumn | SQL): SQL {
  return notExists(sql`(SELECT 1 FROM ${storefrontOrders} WHERE ${storefrontOrders.documentId} = ${documentId}
    AND ${inArray(storefrontOrders.status, [...TREASURY_SITE_ORDER_OPEN_STATUSES])})`);
}

/** Of these documents, the proformas of open site orders */
export async function openSiteOrderDocumentIds(executor: DbExecutor, documentIds: readonly number[]): Promise<Set<number>> {
  if (documentIds.length === 0) return new Set();
  const rows = await executor.select({ documentId: storefrontOrders.documentId }).from(storefrontOrders)
    .where(and(inArray(storefrontOrders.documentId, [...documentIds]), inArray(storefrontOrders.status, [...TREASURY_SITE_ORDER_OPEN_STATUSES])));
  return new Set(rows.map(r => r.documentId));
}
