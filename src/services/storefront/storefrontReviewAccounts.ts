import { and, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { storefrontBuyerAccounts, storefrontReviews } from '../../db/schema.js';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): the order every change of an account's reviews keeps, as
 * its requests «موجود شد خبرم کن» do (`storefrontStockAlertAccounts.ts`): the account's row `FOR KEY SHARE` (a takeover,
 * which holds it `FOR UPDATE`, and a review wait for each other, never deadlock), then the account's own lock for its
 * reviews (two writes of one account wait for each other: one live review an item holds).
 */
export async function lockAccountReviews(tx: DbExecutor, accountId: number): Promise<void> {
  await tx.select({ id: storefrontBuyerAccounts.id }).from(storefrontBuyerAccounts).where(eq(storefrontBuyerAccounts.id, accountId)).for('key share');
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`storefront-reviews:${accountId}`}))`);
}

/**
 * The owner of a phone nobody had proved takes an account over (an SMS sign-in, a reset by phone, or a colleague's
 * approval of a wholesale request whose phone was never proved): the reviews its maker wrote are left out of the buyer's
 * own list from now on, so the phone's owner can neither change nor remove words another wrote, and the item
 * reviewed takes no second review of this account (`deliveredOrderOf`).
 * The site and the ERP still show them as they were (a review stands on an order that was delivered, under the name its
 * writer had). The caller holds the account's row `FOR UPDATE`. Returns how many were hidden.
 */
export async function hideEarlierHolderReviews(tx: DbExecutor, accountId: number, now: string): Promise<number> {
  const hidden = await tx.update(storefrontReviews)
    .set({ buyerHidden: 1, updatedAt: now, version: sql`${storefrontReviews.version} + 1` })
    .where(and(eq(storefrontReviews.accountId, accountId), eq(storefrontReviews.buyerHidden, 0), eq(storefrontReviews.isDeleted, 0)))
    .returning({ id: storefrontReviews.id });
  return hidden.length;
}
