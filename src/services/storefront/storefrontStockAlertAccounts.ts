import { and, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { storefrontBuyerAccounts, storefrontStockAlerts } from '../../db/schema.js';

/**
 * v12 phase 12d review (round 3): the one order every change of an account's waiting requests keeps: the account's row
 * (`FOR KEY SHARE`, so a takeover, which holds it `FOR UPDATE`, and a request wait for each other, never deadlock), then
 * the account's own lock (two requests of one account wait for each other: the cap and the one waiting row hold).
 */
export async function lockAccountRequests(tx: DbExecutor, accountId: number): Promise<void> {
  await tx.select({ id: storefrontBuyerAccounts.id }).from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.id, accountId)).for('key share');
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`storefront-stock-alerts:${accountId}`}))`);
}

/**
 * v12 phase 12d review: the owner of a phone nobody had proved takes an account over (an SMS sign-in, a reset by phone,
 * or a colleague's approval of a wholesale request whose phone was never proved): the requests «موجود شد خبرم کن» its
 * maker left waiting are cancelled in the same transaction, so the phone's owner is never texted for products they did
 * not ask about, and every request of the maker is left out of the buyer's own list from now on (round 2: the answered
 * ones of the last days named the maker's products). The ERP's log still shows them. Returns how many were cancelled.
 * The caller holds the account's row `FOR UPDATE`, so a request of the maker's session waits for this and then finds
 * that session ended (`askStockAlert`), and the email step cannot bring a hidden request back (`waitAgain`).
 */
export async function cancelWaitingAlertsOf(tx: DbExecutor, accountId: number, now: string): Promise<number> {
  const cancelled = await tx.update(storefrontStockAlerts)
    .set({ status: 'cancelled', error: 'حساب به دارندهٔ شمارهٔ همراه رسید', buyerHidden: 1, updatedAt: now, version: sql`${storefrontStockAlerts.version} + 1` })
    .where(and(eq(storefrontStockAlerts.accountId, accountId), eq(storefrontStockAlerts.status, 'waiting')))
    .returning({ id: storefrontStockAlerts.id });
  await tx.update(storefrontStockAlerts)
    .set({ buyerHidden: 1, updatedAt: now, version: sql`${storefrontStockAlerts.version} + 1` })
    .where(and(eq(storefrontStockAlerts.accountId, accountId), eq(storefrontStockAlerts.buyerHidden, 0)));
  return cancelled.length;
}
