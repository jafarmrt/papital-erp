import type { Request } from 'express';
import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { storefrontMenuItems, storefrontMenus } from '../../db/schema.js';
import { logActivity } from '../../lib/auditLogger.js';
import { nextVersion } from '../../lib/occHelper.js';

/** The menus' part of a collection's or a category's rename (`storefrontCollectionRename.service.ts`, `storefrontCategoryRename.service.ts`) */
const MENU_ENTITY = 'منوی سایت';

/**
 * A menu is saved whole under its place's version: every place is locked first (in order), so a save that adds a link to
 * the old name either lands before the rename reads or waits, and the version advances so an editor open on it is told
 */
export async function lockMenuPlaces(tx: DbExecutor): Promise<void> {
  await tx.select({ location: storefrontMenus.location }).from(storefrontMenus).orderBy(asc(storefrontMenus.location)).for('update');
}

/** The live menu links that `links` names lead to `to`; answers the places changed, each with its new version and audit row */
export async function renameMenuLinks(
  req: Request, tx: DbExecutor, rename: { links: SQL; from: string; to: string; said: (what: string) => string; at: string },
): Promise<string[]> {
  const { from, to, said, at } = rename;
  const actor = String((req.user as { username?: string } | undefined)?.username ?? '');
  const links = await tx.select({ id: storefrontMenuItems.id, location: storefrontMenuItems.location }).from(storefrontMenuItems)
    .where(and(eq(storefrontMenuItems.isDeleted, 0), rename.links));
  const places = [...new Set(links.map(l => l.location))].sort();
  for (const location of places) {
    const [menu] = await tx.select().from(storefrontMenus).where(eq(storefrontMenus.location, location));
    const ids = links.filter(l => l.location === location).map(l => l.id);
    await tx.update(storefrontMenuItems).set({ target: to, updatedBy: actor, updatedAt: at }).where(inArray(storefrontMenuItems.id, ids));
    if (menu) await tx.update(storefrontMenus).set({ version: nextVersion(menu.version), updatedBy: actor, updatedAt: at }).where(eq(storefrontMenus.location, location));
    await logActivity({ req, tx, action: 'UPDATE', entity: MENU_ENTITY, entityId: location, description: said(`${ids.length.toLocaleString('fa-IR')} پیوند منو`), details: { menuItemIds: ids, before: { target: from }, after: { target: to } } });
  }
  return places;
}
