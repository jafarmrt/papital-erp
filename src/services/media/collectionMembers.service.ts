import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { items } from '../../db/schema.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { PRODUCT_CARD_LIMITS, normalizeCollections } from '../../lib/media/productCard.js';
import { nextVersion } from '../../lib/occHelper.js';
import type { CollectionMembersResult } from '../../lib/storefront/storefrontCollectionContracts.js';

/**
 * Collections in bulk (owner request 2026-12-01, V12_SITE_NEXT_START_PLAN.md §12): a collection is a name on the items
 * (`items.collections`, the product card). «کالکشن‌های سایت» adds several products to one collection, or takes several
 * out of it, in one request. The change is one name added to or taken from each item's list: every item is locked
 * (ascending id), only that name moves (the item's other collections and fields stay as they are, so a stale screen
 * cannot overwrite anything), the version of each changed item advances (an item form open elsewhere then gets 409) and
 * each changed item writes its own «کالا» audit row in the same transaction. A product only (`type = 'product'`, live).
 */

/** products changed in one request; a collection holds tens of products, never thousands */
export const COLLECTION_MEMBERS_CHANGE_MAX = 500;

export interface CollectionMembersChange {
  name: string;
  add: readonly number[];
  remove: readonly number[];
}


export interface CollectionMembersActor {
  req?: Request;
  userId?: number;
  username: string;
}

/** the item's own audit entity (`ITEM_AUDIT_ENTITY` of the media library), written here as a literal for the audit retention check */
const ITEM_AUDIT_ENTITY = 'کالا';
const liveProduct = and(eq(items.isDeleted, 0), eq(items.type, 'product'))!;

/** One collection name, cleaned the way the product card cleans it (spaces folded, length checked) */
export function collectionNameOf(value: string): string {
  const parsed = normalizeCollections([value]);
  if (!parsed.ok) throw new ValidationError(parsed.error, { field: 'name' }, 'COLLECTION_NAME_INVALID');
  if (parsed.value.length !== 1) throw new ValidationError('نام کالکشن را بنویسید.', { field: 'name' }, 'COLLECTION_NAME_REQUIRED');
  // a separator inside the name would make two collections of one when the item form reads the list back
  if (/[،,;\n]/.test(parsed.value[0])) throw new ValidationError('نام کالکشن نمی‌تواند «،» یا «;» داشته باشد.', { field: 'name' }, 'COLLECTION_NAME_INVALID');
  return parsed.value[0];
}

/** Every collection name the live products carry, as written (two spellings are two names), in Persian order */
export async function collectionNamesInUse(executor: DbExecutor): Promise<string[]> {
  const rows = await executor.execute(sql`
    SELECT DISTINCT c.name AS name FROM ${items}, unnest(${items.collections}) AS c(name)
     WHERE ${liveProduct} AND btrim(c.name) <> ''`);
  return (rows.rows as Array<{ name: string }>).map(row => row.name).sort((a, b) => a.localeCompare(b, 'fa'));
}

function uniqueIds(ids: readonly number[]): number[] {
  return [...new Set(ids)];
}

/** `POST /api/media/collections/members`: some products into one collection and some out of it, in one transaction */
export async function changeCollectionMembers(input: CollectionMembersChange, actor: CollectionMembersActor): Promise<CollectionMembersResult> {
  const name = collectionNameOf(input.name);
  const add = uniqueIds(input.add);
  const remove = uniqueIds(input.remove);
  if (add.length + remove.length === 0) throw new ValidationError('هیچ محصولی برگزیده نشده است.', undefined, 'COLLECTION_MEMBERS_EMPTY');
  if (add.length + remove.length > COLLECTION_MEMBERS_CHANGE_MAX) {
    throw new ValidationError(`در هر بار حداکثر ${COLLECTION_MEMBERS_CHANGE_MAX.toLocaleString('fa-IR')} محصول را می‌توان جابه‌جا کرد.`, undefined, 'COLLECTION_MEMBERS_TOO_MANY');
  }
  const removing = new Set(remove);
  if (add.some(id => removing.has(id))) throw new ValidationError('یک محصول هم برای افزودن و هم برای برداشتن برگزیده شده است.', undefined, 'COLLECTION_MEMBERS_OVERLAP');
  const ids = [...add, ...remove].sort((a, b) => a - b);

  return orm.transaction(async (tx) => {
    const rows = await tx.select().from(items).where(and(inArray(items.id, ids), liveProduct)).orderBy(asc(items.id)).for('update');
    const found = new Set(rows.map(row => row.id));
    const missing = ids.filter(id => !found.has(id));
    if (missing.length > 0) {
      throw new NotFoundError('برخی از محصولات برگزیده دیگر نیستند (حذف شده‌اند یا محصول نهایی نیستند)؛ صفحه را دوباره باز کنید.', { itemIds: missing }, 'COLLECTION_MEMBER_NOT_FOUND');
    }
    const adding = new Set(add);
    const result: CollectionMembersResult = { name, added: 0, removed: 0, unchanged: 0 };
    for (const row of rows) {
      const before = row.collections ?? [];
      const joining = adding.has(row.id);
      let after: string[];
      let replaced = '';
      if (joining) {
        if (before.includes(name)) {
          result.unchanged += 1;
          continue;
        }
        // the same name in other letter case is the same collection to the item form: it takes the spelling asked for
        replaced = before.find(c => c.toLowerCase() === name.toLowerCase()) ?? '';
        after = [...before.filter(c => c.toLowerCase() !== name.toLowerCase()), name];
        if (after.length > PRODUCT_CARD_LIMITS.collections) {
          throw new ValidationError(
            `محصول «${row.name}» (${row.code}) اکنون ${PRODUCT_CARD_LIMITS.collections.toLocaleString('fa-IR')} کالکشن دارد و کالکشن تازه نمی‌پذیرد.`,
            { itemId: row.id }, 'COLLECTION_MEMBERS_ITEM_FULL',
          );
        }
      } else {
        after = before.filter(c => c !== name);
        if (after.length === before.length) {
          result.unchanged += 1;
          continue;
        }
      }
      await tx.update(items).set({ collections: after, version: nextVersion(row.version) }).where(eq(items.id, row.id));
      await logActivity({
        tx, req: actor.req, userId: actor.userId, username: actor.username, action: 'UPDATE', entity: ITEM_AUDIT_ENTITY, entityId: row.id,
        description: joining
          ? `کالای «${row.name}» (${row.code}) به کالکشن «${name}» افزوده شد${replaced ? ` (به جای «${replaced}»)` : ''}`
          : `کالای «${row.name}» (${row.code}) از کالکشن «${name}» برداشته شد`,
        details: { before: { collections: before }, after: { collections: after }, collection: name, ...(replaced ? { replaced } : {}) },
      });
      if (joining) result.added += 1;
      else result.removed += 1;
    }
    return result;
  });
}

/**
 * Collections in bulk, piece 12-2: a collection renamed (or merged into another), in the caller's transaction
 * (`storefrontCollectionRename.service.ts`). Every live product carrying `from` is locked (ascending id) and carries `to`
 * in its place instead: a product that already has `to` keeps one of it, and a spelling of `to` in other letter case
 * gives way to `to`. Each product's version advances and writes one «کالا» audit row. Answers the ids changed.
 */
export async function renameCollectionOnItems(tx: DbExecutor, from: string, to: string, actor: CollectionMembersActor): Promise<number[]> {
  const rows = await tx.select().from(items).where(and(liveProduct, sql`${from} = ANY(${items.collections})`)).orderBy(asc(items.id)).for('update');
  const changed: number[] = [];
  for (const row of rows) {
    const before = row.collections ?? [];
    const mapped = before.map(c => (c === from ? to : c)).filter(c => c === to || c.toLowerCase() !== to.toLowerCase());
    const after = [...new Set(mapped)];
    await tx.update(items).set({ collections: after, version: nextVersion(row.version) }).where(eq(items.id, row.id));
    await logActivity({
      tx, req: actor.req, userId: actor.userId, username: actor.username, action: 'UPDATE', entity: ITEM_AUDIT_ENTITY, entityId: row.id,
      description: `کالکشن «${from}» کالای «${row.name}» (${row.code}) به «${to}» تغییر نام داد`,
      details: { before: { collections: before }, after: { collections: after }, renamedFrom: from, renamedTo: to },
    });
    changed.push(row.id);
  }
  return changed;
}
