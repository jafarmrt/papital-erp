import { eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { storefrontOrderRefunds, storefrontOrders, treasuryTransactions } from '../../db/schema.js';
import { qualifiedColumn } from '../../db/qualifiedColumn.js';
import { isRefundStatus, type RefundStatus } from '../../lib/storefront/storefrontOrderFollowUp.js';

/**
 * v12 (docs/rules/treasury.md «Site Orders: Late Payments, Refunds and Unanswered Receipts»): the one refund of an order, read
 * with its treasury payment. A payment voided in the treasury since paid nothing back, so its refund is owed again; every
 * read goes through here (the list by `owesRefund`), never through the stored status alone.
 */
export interface OrderRefund {
  row: typeof storefrontOrderRefunds.$inferSelect;
  status: RefundStatus;
  /** the payment's treasury number; on an open refund, of the one that was voided */
  treasuryNumber: string;
}

export async function refundOfOrder(executor: DbExecutor, orderId: number, lock = false): Promise<OrderRefund | null> {
  const query = executor.select({
    row: storefrontOrderRefunds, number: treasuryTransactions.transactionNumber, treasuryStatus: treasuryTransactions.status, isDeleted: treasuryTransactions.isDeleted,
  }).from(storefrontOrderRefunds)
    .leftJoin(treasuryTransactions, eq(treasuryTransactions.id, storefrontOrderRefunds.treasuryTransactionId))
    .where(eq(storefrontOrderRefunds.orderId, orderId));
  const [found] = lock ? await query.for('update', { of: storefrontOrderRefunds }) : await query;
  if (!found) return null;
  const stored = isRefundStatus(found.row.status) ? found.row.status : 'open';
  const undone = stored === 'paid' && (found.treasuryStatus !== 'completed' || found.isDeleted === 1);
  return { row: found.row, status: undone ? 'open' : stored, treasuryNumber: found.number ?? '' };
}

/** A query condition on `storefront_orders`: money of the order is still owed back */
export const owesRefund = sql<boolean>`EXISTS (
  SELECT 1 FROM storefront_order_refunds f LEFT JOIN treasury_transactions t ON t.id = f.treasury_transaction_id
  WHERE f.order_id = ${qualifiedColumn(storefrontOrders.id)}
    AND (f.status = 'open' OR (f.status = 'paid' AND (t.status <> 'completed' OR t.is_deleted = 1))))`;
