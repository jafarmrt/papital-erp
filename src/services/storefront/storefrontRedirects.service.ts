import type { Request } from 'express';
import { and, asc, desc, eq, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { items, storefrontPages, storefrontProducts, storefrontRedirects } from '../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { OptimisticLockError, nextVersion } from '../../lib/occHelper.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { foldedContains } from '../../lib/search/searchSql.js';
import {
  REDIRECTS_MAX, REDIRECT_NOTE_MAX, REDIRECT_TARGET_KIND_TITLES, legacyPathError, legacyPathKey, redirectTargetError,
  type RedirectSource, type RedirectTargetKind,
} from '../../lib/storefront/storefrontSeoRules.js';
import { hiddenCollectionNames } from './storefrontCollectionPlaces.js';
import type {
  StorefrontPublicRedirect, StorefrontRedirectInput, StorefrontRedirectPage, StorefrontRedirectRow,
} from '../../lib/storefront/storefrontSeoContracts.js';

/**
 * v11 phase 8.5 (package 18, start plan 8.5 §2): the old addresses of the WooCommerce site and where each goes on the new
 * site, so a link in an Instagram post, a search result or a buyer's bookmark keeps working after the switch. The list is
 * filtered and paged on the server; every write is one row under its version with one audit row in the same
 * transaction, and every write (and the reading of the WooCommerce site) takes the table's transaction lock, so two saves
 * of one old address never both pass the uniqueness check. Removing is a soft delete.
 */
export const REDIRECT_PAGE_MAX = 100;
const LOCK_NAME = 'storefront_redirects';

/** the one lock every writer of redirects takes first (a rename of a collection takes it before its other rows too) */
export const lockRedirects = (tx: DbExecutor) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${LOCK_NAME}))`);
const userOf = (req: Request) => String((req.user as { username?: string } | undefined)?.username ?? '');

export interface RedirectListQuery {
  page: number;
  limit: number;
  q: string;
  source: RedirectSource | '';
}

type RawRow = typeof storefrontRedirects.$inferSelect;

async function rowsWithTargets(executor: DbExecutor, rows: RawRow[]): Promise<StorefrontRedirectRow[]> {
  const itemIds = [...new Set(rows.map(r => r.targetItemId).filter((id): id is number => id !== null))];
  const targets = itemIds.length === 0 ? [] : await executor.select({
    itemId: items.id, code: items.code, name: items.name, slug: storefrontProducts.slug, published: storefrontProducts.isPublished,
  }).from(items).leftJoin(storefrontProducts, eq(storefrontProducts.itemId, items.id)).where(inArray(items.id, itemIds));
  const byItem = new Map(targets.map(t => [t.itemId, t]));
  return rows.map(r => {
    const target = r.targetItemId === null ? undefined : byItem.get(r.targetItemId);
    return {
      id: r.id, fromPath: r.fromPath, targetKind: r.targetKind as RedirectTargetKind, targetItemId: r.targetItemId, target: r.target,
      note: r.note, isActive: r.isActive === 1, source: r.source as RedirectSource,
      targetCode: target?.code ?? '', targetName: target?.name ?? '', targetSlug: target?.published === 1 ? (target.slug ?? '') : '',
      version: r.version,
    };
  });
}

export async function listRedirects(query: RedirectListQuery): Promise<StorefrontRedirectPage> {
  const page = Math.max(1, query.page);
  const limit = Math.min(REDIRECT_PAGE_MAX, Math.max(1, query.limit));
  const conditions: SQL[] = [eq(storefrontRedirects.isDeleted, 0)];
  if (query.source) conditions.push(eq(storefrontRedirects.source, query.source));
  // the old address by its key (a pasted link or an encoded path finds its row), the target, the note and the product
  const key = legacyPathKey(query.q);
  const searched = foldedContains([storefrontRedirects.fromPath, storefrontRedirects.target, storefrontRedirects.note, items.code, items.name], query.q);
  const byKey = key ? sql`${storefrontRedirects.fromPath} = ${key}` : undefined;
  if (searched || byKey) conditions.push((byKey && searched ? sql`(${byKey} OR ${searched})` : (byKey ?? searched)) as SQL);
  const where = and(...conditions);
  const [{ total }] = await orm.select({ total: sql<number>`count(*)::int` }).from(storefrontRedirects)
    .leftJoin(items, eq(items.id, storefrontRedirects.targetItemId)).where(where);
  const rows = await orm.select({ row: storefrontRedirects }).from(storefrontRedirects)
    .leftJoin(items, eq(items.id, storefrontRedirects.targetItemId)).where(where)
    .orderBy(desc(storefrontRedirects.id)).limit(limit).offset((page - 1) * limit);
  return { data: await rowsWithTargets(orm, rows.map(r => r.row)), total, page, limit };
}

interface CheckedInput {
  fromPath: string;
  targetKind: RedirectTargetKind;
  targetItemId: number | null;
  target: string;
  note: string;
  isActive: boolean;
}

async function checkedInput(tx: DbExecutor, input: StorefrontRedirectInput): Promise<CheckedInput> {
  const pathProblem = legacyPathError(input.fromPath);
  if (pathProblem) throw new ValidationError(pathProblem, { field: 'fromPath' }, 'STOREFRONT_REDIRECT_FROM_INVALID');
  const fromPath = legacyPathKey(input.fromPath) as string;
  const target = input.targetKind === 'product' ? '' : input.target.trim();
  const targetProblem = redirectTargetError(input.targetKind, target);
  if (targetProblem) throw new ValidationError(targetProblem, { field: 'target' }, 'STOREFRONT_REDIRECT_TARGET_INVALID');
  if (input.targetKind === 'path' && legacyPathKey(target) === fromPath) {
    throw new ValidationError('نشانی مقصد همان نشانی قدیمی است.', { field: 'target' }, 'STOREFRONT_REDIRECT_TARGET_INVALID');
  }
  const note = input.note.trim();
  if (note.length > REDIRECT_NOTE_MAX) {
    throw new ValidationError(`یادداشت حداکثر ${REDIRECT_NOTE_MAX.toLocaleString('fa-IR')} نویسه است.`, { field: 'note' }, 'STOREFRONT_REDIRECT_NOTE_TOO_LONG');
  }
  let targetItemId: number | null = null;
  if (input.targetKind === 'product') {
    if (!input.targetItemId) throw new ValidationError('محصول مقصد را انتخاب کنید.', { field: 'targetItemId' }, 'STOREFRONT_REDIRECT_TARGET_INVALID');
    const [item] = await tx.select({ id: items.id }).from(items)
      .where(and(eq(items.id, input.targetItemId), eq(items.isDeleted, 0), eq(items.type, 'product'))).for('share');
    if (!item) throw new ValidationError('محصول مقصد پیدا نشد.', { field: 'targetItemId' }, 'STOREFRONT_REDIRECT_TARGET_INVALID');
    targetItemId = item.id;
  }
  return { fromPath, targetKind: input.targetKind, targetItemId, target, note, isActive: input.isActive };
}

async function assertFromFree(tx: DbExecutor, fromPath: string, exceptId: number | null): Promise<void> {
  const [taken] = await tx.select({ id: storefrontRedirects.id }).from(storefrontRedirects)
    .where(and(eq(storefrontRedirects.fromPath, fromPath), eq(storefrontRedirects.isDeleted, 0), exceptId === null ? sql`true` : sql`${storefrontRedirects.id} <> ${exceptId}`))
    .limit(1);
  if (taken) throw new ConflictError(`برای نشانی «${fromPath}» پیش‌تر انتقالی ثبت شده است.`, { id: taken.id }, 'STOREFRONT_REDIRECT_FROM_TAKEN');
}

/**
 * v12 phase 10c (review): a page of «صفحه‌های سایت» that is on the site answers at its own address; a redirect away from
 * it would never be followed there, yet it would carry off every earlier address that leads to the page. Asked of a new
 * row and of a row whose old address is changed, not of another edit of a row that is already there.
 */
async function assertNoPageAt(tx: DbExecutor, fromPath: string): Promise<void> {
  const slug = /^\/pages\/([a-z0-9-]+)$/.exec(fromPath)?.[1];
  if (slug) {
    const [page] = await tx.select({ id: storefrontPages.id }).from(storefrontPages)
      .where(and(eq(storefrontPages.slug, slug), eq(storefrontPages.kind, 'custom'), eq(storefrontPages.isDeleted, 0), isNotNull(storefrontPages.published))).limit(1);
    if (page) {
      throw new ConflictError('در این نشانی صفحه‌ای روی سایت است؛ برای عوض کردن نشانی آن، از «تغییر نشانی» در «صفحه‌های سایت» استفاده کنید.', { field: 'fromPath' }, 'STOREFRONT_REDIRECT_FROM_IS_PAGE');
    }
  }
}

const auditView = (r: Pick<RawRow, 'fromPath' | 'targetKind' | 'targetItemId' | 'target' | 'note' | 'isActive'>) => ({
  fromPath: r.fromPath, targetKind: r.targetKind, targetItemId: r.targetItemId, target: r.target, note: r.note, isActive: r.isActive === 1,
});

async function oneRow(id: number): Promise<StorefrontRedirectRow> {
  const [row] = await orm.select().from(storefrontRedirects).where(and(eq(storefrontRedirects.id, id), eq(storefrontRedirects.isDeleted, 0)));
  if (!row) throw new NotFoundError('انتقال نشانی پیدا نشد.', undefined, 'STOREFRONT_REDIRECT_NOT_FOUND');
  return (await rowsWithTargets(orm, [row]))[0];
}

export async function createRedirect(req: Request, input: StorefrontRedirectInput): Promise<StorefrontRedirectRow> {
  const id = await orm.transaction(async (tx) => {
    await lockRedirects(tx);
    const values = await checkedInput(tx, input);
    await assertFromFree(tx, values.fromPath, null);
    await assertNoPageAt(tx, values.fromPath);
    const [created] = await tx.insert(storefrontRedirects).values({
      ...values, isActive: values.isActive ? 1 : 0, source: 'manual', createdBy: userOf(req), updatedBy: userOf(req),
    }).returning({ id: storefrontRedirects.id });
    await logActivity({
      req, tx, action: 'CREATE', entity: 'فروشگاه سایت', entityId: `redirect-${created.id}`,
      description: `انتقال نشانی قدیمی «${values.fromPath}» به ${REDIRECT_TARGET_KIND_TITLES[values.targetKind]} ثبت شد`,
      details: { after: auditView({ ...values, isActive: values.isActive ? 1 : 0 }) },
    });
    return created.id;
  });
  return oneRow(id);
}

async function lockedRow(tx: DbExecutor, id: number, version: number): Promise<RawRow> {
  const [current] = await tx.select().from(storefrontRedirects)
    .where(and(eq(storefrontRedirects.id, id), eq(storefrontRedirects.isDeleted, 0))).for('update');
  if (!current) throw new NotFoundError('انتقال نشانی پیدا نشد.', undefined, 'STOREFRONT_REDIRECT_NOT_FOUND');
  if (current.version !== version) {
    throw new OptimisticLockError({ entityType: 'StorefrontRedirect', entityId: id, expectedVersion: version, currentVersion: current.version });
  }
  return current;
}

/** An edit by hand makes the row a manual one, so the next reading of the WooCommerce site leaves it as the owner set it */
export async function updateRedirect(req: Request, id: number, input: StorefrontRedirectInput & { version: number }): Promise<StorefrontRedirectRow> {
  await orm.transaction(async (tx) => {
    await lockRedirects(tx);
    const current = await lockedRow(tx, id, input.version);
    const values = await checkedInput(tx, input);
    await assertFromFree(tx, values.fromPath, id);
    if (values.fromPath !== current.fromPath) await assertNoPageAt(tx, values.fromPath);
    const after = { ...values, isActive: values.isActive ? 1 : 0 };
    if (JSON.stringify(auditView(current)) === JSON.stringify(auditView(after))) return;
    await tx.update(storefrontRedirects).set({
      ...after, source: 'manual', updatedBy: userOf(req), updatedAt: systemNowUtcIso(), version: nextVersion(current.version),
    }).where(eq(storefrontRedirects.id, id));
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'فروشگاه سایت', entityId: `redirect-${id}`,
      description: `انتقال نشانی قدیمی «${values.fromPath}» ویرایش شد`, details: { before: auditView(current), after: auditView(after) },
    });
  });
  return oneRow(id);
}

/** A switch sends its target state (`AGENTS.md` §6.9): a repeat changes nothing */
export async function setRedirectActive(req: Request, id: number, active: boolean, version: number): Promise<StorefrontRedirectRow> {
  await orm.transaction(async (tx) => {
    await lockRedirects(tx);
    const current = await lockedRow(tx, id, version);
    if ((current.isActive === 1) === active) return;
    await tx.update(storefrontRedirects).set({
      isActive: active ? 1 : 0, updatedBy: userOf(req), updatedAt: systemNowUtcIso(), version: nextVersion(current.version),
    }).where(eq(storefrontRedirects.id, id));
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'فروشگاه سایت', entityId: `redirect-${id}`,
      description: `انتقال نشانی قدیمی «${current.fromPath}» ${active ? 'روشن' : 'خاموش'} شد`,
      details: { before: { isActive: current.isActive === 1 }, after: { isActive: active } },
    });
  });
  return oneRow(id);
}

export async function deleteRedirect(req: Request, id: number, version: number): Promise<void> {
  await orm.transaction(async (tx) => {
    await lockRedirects(tx);
    const current = await lockedRow(tx, id, version);
    await tx.update(storefrontRedirects).set({
      isDeleted: 1, updatedBy: userOf(req), updatedAt: systemNowUtcIso(), version: nextVersion(current.version),
    }).where(eq(storefrontRedirects.id, id));
    await logActivity({
      req, tx, action: 'DELETE', entity: 'فروشگاه سایت', entityId: `redirect-${id}`,
      description: `انتقال نشانی قدیمی «${current.fromPath}» حذف شد`, details: { before: auditView(current) },
    });
  });
}

/** The key of a page's address in this table, or null for an address whose key is not itself (it could not be told from another) */
const pageKey = (path: string): string | null => (legacyPathKey(path) === path ? path : null);

async function removeRedirect(req: Request, tx: DbExecutor, row: RawRow, why: string): Promise<void> {
  await tx.update(storefrontRedirects).set({ isDeleted: 1, updatedBy: userOf(req), updatedAt: systemNowUtcIso(), version: nextVersion(row.version) })
    .where(eq(storefrontRedirects.id, row.id));
  await logActivity({
    req, tx, action: 'DELETE', entity: 'فروشگاه سایت', entityId: `redirect-${row.id}`,
    description: `انتقال نشانی قدیمی «${row.fromPath}» حذف شد، ${why}`, details: { before: auditView(row) },
  });
}

/**
 * v12 phase 10c: a page of «صفحه‌های سایت» is published at `path`, so no redirect may lead away from that address any
 * more (the site would follow it whenever the page could not be read, and other redirects would be led on through it).
 * In the publisher's own transaction.
 */
export async function clearRedirectFrom(req: Request, tx: DbExecutor, path: string): Promise<void> {
  const key = pageKey(path);
  if (!key) return;
  await lockRedirects(tx);
  const rows = await tx.select().from(storefrontRedirects).where(and(eq(storefrontRedirects.isDeleted, 0), eq(storefrontRedirects.fromPath, key))).for('update');
  for (const row of rows) await removeRedirect(req, tx, row, 'چون صفحه‌ای به همین نشانی روی سایت آمد');
}

/**
 * v12 phase 10c: a page's address changed from `from` to `to`, in the changer's own transaction
 * (`storefrontPageMove.service.ts`, and a draft save of a page that is off the site). Whatever the page's state:
 * redirects that led to the old address lead to the new one, so an earlier address never ends at an address the page
 * has left (one that would then lead from the new address to itself is removed instead). And when the page is on the
 * site: a redirect away from the new address is removed (a page lives there now; an earlier move in the other
 * direction leaves such a row), and the old address itself goes to the new one: a row made here, or the row the owner
 * already kept on it, pointed anew and switched on. Each row changed writes its own audit row.
 * Answers whether the old address now leads to the new one.
 */
export async function redirectMovedPage(req: Request, tx: DbExecutor, move: { from: string; to: string; title: string; onSite: boolean }): Promise<boolean> {
  const fromKey = pageKey(move.from);
  const toKey = pageKey(move.to);
  if (!toKey || fromKey === toKey) return false;
  await lockRedirects(tx);
  const actor = userOf(req);
  const at = systemNowUtcIso();

  // a target is matched by its key, so one written with a last slash, a query, in capitals or behind `/index.php`
  // (`/pages/a/`, `/pages/a?x=1`, `/pages/A`) follows too: the rows that hold the address anywhere are read through the
  // lists' own folded search (no pattern is built here), then told apart by their key
  const near = await tx.select().from(storefrontRedirects)
    .where(and(eq(storefrontRedirects.isDeleted, 0), eq(storefrontRedirects.targetKind, 'path'), foldedContains([storefrontRedirects.target], move.from))).for('update');
  const led = near.filter(row => row.target === move.from || (fromKey !== null && legacyPathKey(row.target) === fromKey));
  for (const row of led) {
    if (row.fromPath === toKey) {
      await removeRedirect(req, tx, row, 'چون صفحه به همین نشانی برگشت');
      continue;
    }
    await tx.update(storefrontRedirects).set({ target: move.to, updatedBy: actor, updatedAt: at, version: nextVersion(row.version) }).where(eq(storefrontRedirects.id, row.id));
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'فروشگاه سایت', entityId: `redirect-${row.id}`,
      description: `مقصد انتقال نشانی قدیمی «${row.fromPath}» به نشانی تازهٔ صفحه عوض شد`,
      details: { before: auditView(row), after: auditView({ ...row, target: move.to }) },
    });
  }
  if (!move.onSite || !fromKey) return false;

  const live = await tx.select().from(storefrontRedirects)
    .where(and(eq(storefrontRedirects.isDeleted, 0), inArray(storefrontRedirects.fromPath, [fromKey, toKey]))).for('update');
  for (const away of live.filter(r => r.fromPath === toKey)) await removeRedirect(req, tx, away, 'چون صفحه‌ای به همین نشانی آمد');

  const note = `تغییر نشانی صفحهٔ «${move.title}»`.slice(0, REDIRECT_NOTE_MAX);
  const own = live.find(r => r.fromPath === fromKey);
  const values = { targetKind: 'path' as const, targetItemId: null, target: move.to, note, isActive: 1 };
  if (own) {
    await tx.update(storefrontRedirects).set({ ...values, updatedBy: actor, updatedAt: at, version: nextVersion(own.version) }).where(eq(storefrontRedirects.id, own.id));
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'فروشگاه سایت', entityId: `redirect-${own.id}`,
      description: `انتقال نشانی قدیمی «${fromKey}» به نشانی تازهٔ صفحه داده شد`, details: { before: auditView(own), after: auditView({ ...own, ...values }) },
    });
    return true;
  }
  const [created] = await tx.insert(storefrontRedirects).values({ fromPath: fromKey, ...values, source: 'manual', createdBy: actor, updatedBy: actor })
    .returning({ id: storefrontRedirects.id });
  await logActivity({
    req, tx, action: 'CREATE', entity: 'فروشگاه سایت', entityId: `redirect-${created.id}`,
    description: `انتقال نشانی «${fromKey}» به نشانی تازهٔ صفحه ثبت شد`, details: { after: auditView({ fromPath: fromKey, ...values }) },
  });
  return true;
}

/** The two kinds of list a name of the ERP has an address for on the site */
type NamedList = 'collection' | 'category';
const NAMED_LISTS = { collection: { path: '/collections/', title: 'کالکشن', fresh: 'کالکشن تازهٔ' }, category: { path: '/categories/', title: 'دسته', fresh: 'دستهٔ تازهٔ' } } as const;

/**
 * The key of a collection's or a category's address in «نشانی‌های سایت قبلی», or null when it has none: a key without the
 * name's own segment (a name «feed», «amp» or «embed» is dropped by the folding) is never written
 */
export function nameAddressKey(kind: NamedList, name: string): string | null {
  const { path } = NAMED_LISTS[kind];
  const key = legacyPathKey(`${path}${encodeURIComponent(name)}`);
  return key?.startsWith(path) ? key : null;
}

/**
 * v12 (package 6): for names a link of the site still holds, the name each was renamed to since, by the redirect the
 * rename left on the old address (an earlier rename's row was pointed anew by the later one, so one step is enough)
 */
export async function renamedSince(executor: DbExecutor, kind: NamedList, names: readonly string[]): Promise<Map<string, string>> {
  const keys = new Map(names.map(name => [name, nameAddressKey(kind, name)]));
  const asked = [...new Set(keys.values())].filter((key): key is string => key !== null);
  if (asked.length === 0) return new Map();
  const rows = await executor.select({ from: storefrontRedirects.fromPath, target: storefrontRedirects.target }).from(storefrontRedirects)
    .where(and(eq(storefrontRedirects.isDeleted, 0), eq(storefrontRedirects.isActive, 1), eq(storefrontRedirects.targetKind, kind), inArray(storefrontRedirects.fromPath, asked)));
  const targets = new Map(rows.map(r => [r.from, r.target]));
  return new Map([...keys].flatMap(([name, key]) => {
    const target = key === null ? undefined : targets.get(key);
    return target === undefined ? [] : [[name, target] as const];
  }));
}

/**
 * Collections in bulk, piece 12-2, and a category's rename (v12, package 6): a collection or a category renamed from
 * `from` to `to`, in the renamer's transaction. Redirects that led to the old name lead to the new one, and the old
 * name's address itself goes to the new one (the row already kept on that address is pointed anew and switched on, else a
 * row is made; `ownAddress` false: the old name never was a page of the site, so no row is made). The site never sends an
 * address back to itself, so an old name whose address folds to the new one's («ي/ی», capitals) is safe. Each row changed
 * writes its own audit row. Answers whether the old address now leads to the new one.
 */
export async function redirectRenamedName(req: Request, tx: DbExecutor, kind: NamedList, rename: { from: string; to: string }, ownAddress = true): Promise<boolean> {
  await lockRedirects(tx);
  const actor = userOf(req);
  const at = systemNowUtcIso();
  const { title, fresh } = NAMED_LISTS[kind];
  const fromKey = nameAddressKey(kind, rename.from);
  const toKey = nameAddressKey(kind, rename.to);
  // the rows that led to the old name lead to the new one; so does a row kept on the new name's own address (a name
  // reused, or two names swapped, would otherwise leave it leading to another list; the site never sends a page to
  // its own address, and the same address in other letters, «علي» for «علی», still goes on to the new name)
  const led = await tx.select().from(storefrontRedirects)
    .where(and(eq(storefrontRedirects.isDeleted, 0), or(
      and(eq(storefrontRedirects.targetKind, kind), eq(storefrontRedirects.target, rename.from)),
      toKey && toKey !== fromKey ? eq(storefrontRedirects.fromPath, toKey) : sql`false`,
    ))).orderBy(asc(storefrontRedirects.id)).for('update');
  for (const row of led) {
    const toNew = { targetKind: kind, targetItemId: null, target: rename.to };
    if (row.targetKind === kind && row.target === rename.to) continue;
    await tx.update(storefrontRedirects).set({ ...toNew, updatedBy: actor, updatedAt: at, version: nextVersion(row.version) }).where(eq(storefrontRedirects.id, row.id));
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'فروشگاه سایت', entityId: `redirect-${row.id}`,
      description: `مقصد انتقال نشانی قدیمی «${row.fromPath}» به ${fresh} «${rename.to}» عوض شد`,
      details: { before: auditView(row), after: auditView({ ...row, ...toNew }) },
    });
  }
  if (!fromKey || !ownAddress) return false;
  const values = { targetKind: kind, targetItemId: null, target: rename.to, note: `تغییر نام ${title} «${rename.from}»`.slice(0, REDIRECT_NOTE_MAX), isActive: 1 };
  const [own] = await tx.select().from(storefrontRedirects).where(and(eq(storefrontRedirects.isDeleted, 0), eq(storefrontRedirects.fromPath, fromKey))).for('update');
  if (own) {
    if (own.targetKind === kind && own.target === rename.to && own.isActive === 1) return true;
    await tx.update(storefrontRedirects).set({ ...values, updatedBy: actor, updatedAt: at, version: nextVersion(own.version) }).where(eq(storefrontRedirects.id, own.id));
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'فروشگاه سایت', entityId: `redirect-${own.id}`,
      description: `انتقال نشانی قدیمی «${fromKey}» به ${fresh} «${rename.to}» داده شد`, details: { before: auditView(own), after: auditView({ ...own, ...values }) },
    });
    return true;
  }
  const [created] = await tx.insert(storefrontRedirects).values({ fromPath: fromKey, ...values, source: 'manual', createdBy: actor, updatedBy: actor })
    .returning({ id: storefrontRedirects.id });
  await logActivity({
    req, tx, action: 'CREATE', entity: 'فروشگاه سایت', entityId: `redirect-${created.id}`,
    description: `انتقال نشانی «${fromKey}» به ${fresh} «${rename.to}» ثبت شد`, details: { after: auditView({ fromPath: fromKey, ...values }) },
  });
  return true;
}

/**
 * `GET /api/storefront/v1/redirects`: every live, switched-on redirect whose target is on the site: a product only while it
 * is published (by its current slug), the other kinds as saved. A product that left the site drops out, so its old
 * address falls back to the site's own guess (a search) instead of a page that 404s.
 */
export async function publicRedirects(): Promise<StorefrontPublicRedirect[]> {
  const rows = await orm.select({
    from: storefrontRedirects.fromPath, kind: storefrontRedirects.targetKind, target: storefrontRedirects.target,
    slug: storefrontProducts.slug, published: storefrontProducts.isPublished, itemDeleted: items.isDeleted, itemType: items.type,
  }).from(storefrontRedirects)
    .leftJoin(items, eq(items.id, storefrontRedirects.targetItemId))
    .leftJoin(storefrontProducts, eq(storefrontProducts.itemId, storefrontRedirects.targetItemId))
    .where(and(eq(storefrontRedirects.isDeleted, 0), eq(storefrontRedirects.isActive, 1)))
    .orderBy(asc(storefrontRedirects.id)).limit(REDIRECTS_MAX);
  // v12 phase 10c (review): a row from the address of a page that is on the site never goes out (one written before the
  // page came there and switched on later, or by the import): the site must not need its list of pages to ignore it
  const pages = await orm.select({ slug: storefrontPages.slug }).from(storefrontPages)
    .where(and(eq(storefrontPages.kind, 'custom'), eq(storefrontPages.isDeleted, 0), isNotNull(storefrontPages.published)));
  const pageAddresses = new Set(pages.map(page => `/pages/${page.slug}`));
  // collections piece 12-3: a row that leads to a collection kept off the site never goes out (the site names it nowhere)
  const hidden = await hiddenCollectionNames(orm);
  const out: StorefrontPublicRedirect[] = [];
  for (const r of rows) {
    if (pageAddresses.has(r.from)) continue;
    const kind = r.kind as RedirectTargetKind;
    if (kind === 'product') {
      // the same test as the catalog's: a live product item, published on the site
      if (r.published !== 1 || r.itemDeleted !== 0 || r.itemType !== 'product' || !r.slug) continue;
      out.push({ from: r.from, kind, target: r.slug });
    } else {
      if (kind === 'collection' && hidden.has(r.target)) continue;
      out.push({ from: r.from, kind, target: r.target });
    }
  }
  return out;
}
