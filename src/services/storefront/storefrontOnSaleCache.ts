/**
 * v12 phase 7 (site review 1.4): the list of items on the site, kept a few seconds for the site's public reads (the
 * catalog, its search, the facets, campaign cards and «کارهای هم‌طرح»). Every search used to read every published item
 * and its price from the database, so a script sending fresh searches loaded the database the colleagues work on.
 *
 * - Only the public reads use it. An order, a cart quote, a buyer group's prices, the feed and a product's own page read
 *   the database as before, so a price or a publish is never decided from a kept list.
 * - The list is kept per retail price list (the setting it depends on); many reads at once make one database read.
 * - Publishing, unpublishing and saving the site settings forget it at once; anything else (a price changed in the ERP,
 *   an item deleted) shows on the site within `ON_SALE_KEEP_MS`.
 * - One server process (`AGENTS.md` §9.1), so a module-level value is the whole cache. Under `NODE_ENV=test` nothing is
 *   kept unless a test asks for it (`keepOnSaleFor`), so the suites that change a price directly read it at once; the
 *   cache itself is tested in `storefrontOnSaleCache.test.ts`.
 */
export const ON_SALE_KEEP_MS = 5_000;

let keepMs = process.env.NODE_ENV === 'test' ? 0 : ON_SALE_KEEP_MS;
interface Kept<T> { at: number; key: string; list: readonly T[] }
let kept: Kept<unknown> | null = null;
let pending: { key: string; promise: Promise<readonly unknown[]> } | null = null;
/** bumped by `forgetOnSale`, so a read that started before it never stores its older list */
let generation = 0;

/** The kept list for `key` (the retail price list), or the one `read` gives now (kept for the next reads) */
export async function keptOnSale<T>(key: string, read: () => Promise<T[]>): Promise<readonly T[]> {
  if (keepMs <= 0) return read();
  if (kept && kept.key === key && Date.now() - kept.at < keepMs) return kept.list as readonly T[];
  if (pending && pending.key === key) return pending.promise as Promise<readonly T[]>;
  const started = generation;
  const promise: Promise<readonly T[]> = read().then((list) => {
    const frozen = Object.freeze([...list]);
    if (started === generation) kept = { at: Date.now(), key, list: frozen };
    return frozen;
  }).finally(() => {
    if (pending?.promise === promise) pending = null;
  });
  pending = { key, promise };
  return promise;
}

/**
 * v12 phase 12a (start plan §9.2): the sellable stock of every item on the site, for the lists' «فقط کالاهای موجود»
 * filter and its counts (and the bestsellers rows, and site design piece 7's «پیشنهاد ما» order, which puts the items out
 * of stock last), kept as long as the list and forgotten with it. Only these read it; a card's own stock, the cart and
 * an order read the database as before, so a stale count never sells anything.
 */
let keptUnits: { at: number; key: string; units: ReadonlyMap<number, number> } | null = null;
let pendingUnits: { key: string; promise: Promise<ReadonlyMap<number, number>> } | null = null;

/** The kept stock for `key` (the warehouse setting and the list's items), or the one `read` gives now */
export async function keptStock(key: string, read: () => Promise<Map<number, number>>): Promise<ReadonlyMap<number, number>> {
  if (keepMs <= 0) return read();
  if (keptUnits && keptUnits.key === key && Date.now() - keptUnits.at < keepMs) return keptUnits.units;
  if (pendingUnits && pendingUnits.key === key) return pendingUnits.promise;
  const started = generation;
  const promise: Promise<ReadonlyMap<number, number>> = read().then((units) => {
    if (started === generation) keptUnits = { at: Date.now(), key, units };
    return units;
  }).finally(() => {
    if (pendingUnits?.promise === promise) pendingUnits = null;
  });
  pendingUnits = { key, promise };
  return promise;
}

/**
 * Collections piece 12-3: the order of the site's lists of collections («ترتیب نمایش»), for the public reads that list
 * collections (`/facets` on every page of the site, a list's filter choices), kept as long as the list and forgotten with
 * it, so they read the database no more often than before the piece
 */
let keptOrder: { at: number; order: unknown } | null = null;
let pendingOrder: Promise<unknown> | null = null;

/** The kept order, or the one `read` gives now */
export async function keptCollectionOrder<T>(read: () => Promise<T>): Promise<T> {
  if (keepMs <= 0) return read();
  if (keptOrder && Date.now() - keptOrder.at < keepMs) return keptOrder.order as T;
  if (pendingOrder) return pendingOrder as Promise<T>;
  const started = generation;
  const promise: Promise<T> = read().then((order) => {
    if (started === generation) keptOrder = { at: Date.now(), order };
    return order;
  }).finally(() => {
    if (pendingOrder === promise) pendingOrder = null;
  });
  pendingOrder = promise;
  return promise;
}

/** After a publish, an unpublish, a settings save or a collection's place saved: the next public read reads the database */
export function forgetOnSale(): void {
  generation += 1;
  kept = null;
  pending = null;
  keptUnits = null;
  pendingUnits = null;
  keptOrder = null;
  pendingOrder = null;
}

/** For tests: keep the list this long (0 = never), starting empty */
export function keepOnSaleFor(ms: number): void {
  keepMs = ms;
  forgetOnSale();
}
