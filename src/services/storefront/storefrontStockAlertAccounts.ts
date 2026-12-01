import { and, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { storefrontStockAlerts } from '../../db/schema.js';

/**
 * v12 phase 12d review: the owner of a phone nobody had proved takes an account over (an SMS sign-in or a reset by phone):
 * the requests «موجود شد خبرم کن» its maker left waiting are cancelled in the same transaction, so the phone's owner is
 * never texted for products they did not ask about. Returns how many were cancelled.
 */
export async function cancelWaitingAlertsOf(tx: DbExecutor, accountId: number, now: string): Promise<number> {
  const cancelled = await tx.update(storefrontStockAlerts)
    .set({ status: 'cancelled', error: 'حساب به دارندهٔ شمارهٔ همراه رسید', updatedAt: now, version: sql`${storefrontStockAlerts.version} + 1` })
    .where(and(eq(storefrontStockAlerts.accountId, accountId), eq(storefrontStockAlerts.status, 'waiting')))
    .returning({ id: storefrontStockAlerts.id });
  return cancelled.length;
}
