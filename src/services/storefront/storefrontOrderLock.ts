import type { Request } from 'express';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import { and, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, storefrontOrders } from '../../db/schema.js';
import { NotFoundError } from '../../errors/customErrors.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { OptimisticLockError } from '../../lib/occHelper.js';
import { lockStockItems } from '../inventory/stockItemLocks.js';
import type { OrderRecord } from './storefrontOrderView.js';

/** v11 phase 8.2a: how every action of the «سفارش‌های سایت» screen reads, locks and moves an order */
export interface OrderActor { userId?: number; username: string; userFullName?: string }

export const actorOf = (req: Request): OrderActor => ({
  userId: req.user?.id, username: req.user?.fullName || req.user?.username || 'کاربر', userFullName: req.user?.fullName,
});

export async function orderById(executor: DbExecutor, id: number, lock = false): Promise<OrderRecord> {
  const query = executor.select().from(storefrontOrders).where(eq(storefrontOrders.id, id));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw new NotFoundError('سفارش سایت پیدا نشد.', undefined, 'STOREFRONT_ORDER_NOT_FOUND');
  return row;
}

/** Locks the order and checks the screen's version (stale = 409) */
export async function lockedOrder(tx: DbExecutor, id: number, version: number): Promise<OrderRecord> {
  const order = await orderById(tx, id, true);
  if (order.version !== version) {
    throw new OptimisticLockError({ entityType: 'StorefrontOrder', entityId: String(id), expectedVersion: version, currentVersion: order.version });
  }
  return order;
}

export async function moveOrder(tx: DbExecutor, order: OrderRecord, by: string, set: PgUpdateSetSource<typeof storefrontOrders>): Promise<OrderRecord> {
  const [row] = await tx.update(storefrontOrders).set({ ...set, updatedAt: systemNowUtcIso(), updatedBy: by, version: sql`${storefrontOrders.version} + 1` })
    .where(eq(storefrontOrders.id, order.id)).returning();
  return row;
}

/** Locks the stock rows of the order's document, before the customer, the bank and the document (the treasury's lock order) */
export async function lockOrderItems(tx: DbExecutor, order: OrderRecord): Promise<void> {
  const lines = await tx.select({ itemId: documentItems.itemId }).from(documentItems)
    .where(and(eq(documentItems.documentId, order.documentId), eq(documentItems.isDeleted, 0)));
  await lockStockItems(tx, lines.map(l => l.itemId));
}
