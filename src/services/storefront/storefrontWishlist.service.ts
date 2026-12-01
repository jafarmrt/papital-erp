import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { storefrontWishlistItems } from '../../db/schema.js';
import { ConflictError, NotFoundError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { WISHLIST_MAX, type StorefrontWishlist, type StorefrontWishlistSaved } from '../../lib/storefront/storefrontWishlistContracts.js';
import { cardsOfItems, publicItemsOnSale } from './storefrontCatalog.service.js';
import { STOREFRONT_BOT_USER } from './storefrontCustomer.js';
import { requireAccount } from './storefrontBuyerAuth.service.js';
import { wishlistOn } from './storefrontWishlistSwitch.js';

/**
 * v12 phase 12c (start plan V12_SITE_NEXT_START_PLAN.md §9.4): «علاقه‌مندی‌ها», the products a buyer account keeps on
 * the site, and the switch «علاقه‌مندی‌ها روی سایت باشد» (`sf_wishlist_enabled`, off by default; while it is off every
 * wishlist route is the same 404, as are all account routes while the site takes no orders). An account reads and changes
 * only its own list, through its session; a product is added only while it is on the site, and one that leaves the site
 * stays in the list as the name and address the site showed when it was kept (never a name or an address the ERP
 * gives the item later). One account's list changes one at a time (an advisory lock), so the cap and the
 * one live row a product hold under concurrent taps; the partial unique index is the last guard. Every change writes its
 * audit row naming the account and the item only. No screen of the ERP shows an account's list: only how many accounts
 * keep each product (`wishlistCounts`, in «کالاهای سایت»); the audit log and the data export name the account's number,
 * as every other buyer record does, and are for those who may read them. A product kept again after it was taken off
 * is a new row (docs/rules/DEBT_LESSONS.md); the per-buyer limit of the writes bounds how fast rows can grow.
 */
const notFound = () => new NotFoundError('پیدا نشد');

/** The signed-in account, once the switch is on (a 404 before the session is read, like any route the site does not have) */
async function wishlistAccount(rawToken: unknown) {
  if (!await wishlistOn(orm)) throw notFound();
  return requireAccount(rawToken);
}

async function lockList(tx: DbExecutor, accountId: number): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`storefront-wishlist:${accountId}`}))`);
}

const live = (accountId: number) => and(eq(storefrontWishlistItems.accountId, accountId), eq(storefrontWishlistItems.isDeleted, 0));

/** Each item on the site now by its address of today (read before a list's lock is taken: it reads on a pool connection of its own) */
type OnSite = ReadonlyMap<number, string>;
const onSiteNow = async (): Promise<OnSite> => new Map((await publicItemsOnSale()).map(item => [item.itemId, item.slug]));

/**
 * The account's live rows, the newest first, each with the address the site names it by: its address of today while it
 * is on the site, else the one it had when it was kept (what the ERP does with an item off the site is never told)
 */
async function rowsOf(executor: DbExecutor, accountId: number, onSite: OnSite) {
  const rows = await executor.select({
    id: storefrontWishlistItems.id, itemId: storefrontWishlistItems.itemId, keptName: storefrontWishlistItems.productName, keptSlug: storefrontWishlistItems.productSlug,
    keptAt: storefrontWishlistItems.createdAt,
  })
    .from(storefrontWishlistItems)
    .where(live(accountId))
    .orderBy(desc(storefrontWishlistItems.createdAt), desc(storefrontWishlistItems.id));
  return rows.map(r => ({ ...r, onSite: onSite.has(r.itemId), slug: onSite.get(r.itemId) ?? r.keptSlug }));
}

/** The addresses of the kept products on the site now: a heart is only on those (one gone has no heart to press) */
const savedOf = async (executor: DbExecutor, accountId: number, onSite: OnSite): Promise<StorefrontWishlistSaved> => ({
  slugs: (await rowsOf(executor, accountId, onSite)).filter(r => r.onSite).map(r => r.slug), max: WISHLIST_MAX,
});

/** `GET /account/wishlist`: the kept products, each with the card of the site while it is on the site */
export async function myWishlist(rawToken: unknown): Promise<StorefrontWishlist> {
  const account = await wishlistAccount(rawToken);
  const rows = await rowsOf(orm, account.id, await onSiteNow());
  const cards = await cardsOfItems(rows.map(r => r.itemId));
  return {
    data: rows.map((r) => {
      const card = cards.get(r.itemId) ?? null;
      return { slug: card?.slug ?? r.keptSlug, name: card?.name ?? r.keptName, card, keptAt: r.keptAt };
    }),
    max: WISHLIST_MAX,
  };
}

/** `GET /account/wishlist/saved`: only the address names of the kept products on the site, for the hearts of the cards */
export async function mySavedProducts(rawToken: unknown): Promise<StorefrontWishlistSaved> {
  const account = await wishlistAccount(rawToken);
  return savedOf(orm, account.id, await onSiteNow());
}

/** `POST /account/wishlist/:slug`: keeps a product that is on the site now; one already kept stays as it is */
export async function keepProduct(rawToken: unknown, slug: string): Promise<StorefrontWishlistSaved> {
  const account = await wishlistAccount(rawToken);
  const onSale = await publicItemsOnSale();
  const product = onSale.find(item => item.slug === slug);
  if (!product) throw new NotFoundError('این محصول روی سایت نیست.', undefined, 'STOREFRONT_WISHLIST_PRODUCT_NOT_FOUND');
  const onSite: OnSite = new Map(onSale.map(item => [item.itemId, item.slug]));
  return orm.transaction(async (tx) => {
    await lockList(tx, account.id);
    const rows = await tx.select({ itemId: storefrontWishlistItems.itemId }).from(storefrontWishlistItems).where(live(account.id));
    if (!rows.some(r => r.itemId === product.itemId)) {
      if (rows.length >= WISHLIST_MAX) {
        throw new ConflictError(`در علاقه‌مندی‌ها حداکثر ${WISHLIST_MAX.toLocaleString('fa-IR')} محصول می‌ماند؛ یکی را بردارید و دوباره امتحان کنید.`, undefined, 'STOREFRONT_WISHLIST_FULL');
      }
      const [created] = await tx.insert(storefrontWishlistItems)
        .values({ accountId: account.id, itemId: product.itemId, productName: product.name.slice(0, 200), productSlug: product.slug })
        .returning({ id: storefrontWishlistItems.id });
      await logActivity({
        tx, username: STOREFRONT_BOT_USER, action: 'CREATE', entity: 'علاقه‌مندی خریدار سایت', entityId: created.id,
        description: 'محصولی به علاقه‌مندی‌های حساب خریدار سایت افزوده شد', details: { after: { accountId: account.id, itemId: product.itemId } },
      });
    }
    return savedOf(tx, account.id, onSite);
  });
}

/**
 * `DELETE /account/wishlist/:slug`: a soft delete; one not in the list changes nothing. Without `keptAt`, a product on
 * the site by its address today (a heart, or a card's «برداشتن»); with it, the one gone from the site that had this
 * address and was kept then (its «برداشتن» in the list), never a product on the site given that address since.
 */
export async function dropProduct(rawToken: unknown, slug: string, keptAt?: string): Promise<StorefrontWishlistSaved> {
  const account = await wishlistAccount(rawToken);
  const onSite = await onSiteNow();
  return orm.transaction(async (tx) => {
    await lockList(tx, account.id);
    const rows = await rowsOf(tx, account.id, onSite);
    const row = keptAt === undefined
      ? rows.find(r => r.onSite && r.slug === slug)
      : rows.find(r => !r.onSite && r.keptSlug === slug && r.keptAt === keptAt);
    if (row) {
      await tx.update(storefrontWishlistItems)
        .set({ isDeleted: 1, updatedAt: systemNowUtcIso(), version: sql`${storefrontWishlistItems.version} + 1` })
        .where(eq(storefrontWishlistItems.id, row.id));
      await logActivity({
        tx, username: STOREFRONT_BOT_USER, action: 'DELETE', entity: 'علاقه‌مندی خریدار سایت', entityId: row.id,
        description: 'محصولی از علاقه‌مندی‌های حساب خریدار سایت برداشته شد', details: { before: { accountId: account.id, itemId: row.itemId }, after: { isDeleted: true } },
      });
    }
    return savedOf(tx, account.id, onSite);
  });
}

/** «کالاهای سایت»: how many accounts keep each of these items now (no account is named) */
export async function wishlistCounts(executor: DbExecutor, itemIds: readonly number[]): Promise<Map<number, number>> {
  if (itemIds.length === 0) return new Map();
  const rows = await executor.select({ itemId: storefrontWishlistItems.itemId, count: sql<number>`count(*)::int` })
    .from(storefrontWishlistItems)
    .where(and(inArray(storefrontWishlistItems.itemId, [...itemIds]), eq(storefrontWishlistItems.isDeleted, 0)))
    .groupBy(storefrontWishlistItems.itemId);
  return new Map(rows.map(r => [r.itemId, r.count]));
}
