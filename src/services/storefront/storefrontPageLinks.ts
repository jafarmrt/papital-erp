import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { storefrontCollections, storefrontMenuItems, storefrontPages } from '../../db/schema.js';
import { MENU_LOCATIONS } from '../../lib/storefront/storefrontMenuRules.js';
import { PAGES_MAX, pageSectionLinks } from '../../lib/storefront/storefrontPageRules.js';

/** v12 phase 10c: what links a menu and a page of «صفحه‌های سایت»: the pages a menu may name, and the menus that name a page */
export interface PageLinkTarget {
  /** the page's title as «صفحه‌های سایت» lists it */
  title: string;
  /** the page's address on the site */
  href: string;
  /** whether the address answers now: only while the page is published */
  live: boolean;
}

/**
 * v12 phase 10c (migration 0030): the pages a menu link («صفحهٔ متنی») may name, by row id; `ids` narrows the read to
 * the pages a menu names. Only a live page the shop made is here: a removed page is not, and the five base pages are
 * not either (their addresses never change, and the menu builder already offers them as «صفحه‌ای از سایت»). The page's
 * copy itself is not read, only whether there is one (10c review: reading each `published` cost half a second with 200 pages).
 */
export async function pageLinkTargets(executor: DbExecutor, ids?: readonly number[]): Promise<Map<number, PageLinkTarget>> {
  const out = new Map<number, PageLinkTarget>();
  if (ids && ids.length === 0) return out;
  const rows = await executor.select({
    id: storefrontPages.id, slug: storefrontPages.slug, title: storefrontPages.title, onSite: sql<boolean>`${storefrontPages.published} IS NOT NULL`,
  }).from(storefrontPages)
    .where(and(eq(storefrontPages.isDeleted, 0), eq(storefrontPages.kind, 'custom'), ids ? inArray(storefrontPages.id, [...new Set(ids)]) : undefined))
    .orderBy(asc(storefrontPages.id)).limit(PAGES_MAX);
  for (const row of rows) out.set(row.id, { title: row.title, href: `/pages/${row.slug}`, live: row.onSite === true });
  return out;
}

/**
 * The menu places («فهرست‌های سایت») with a live item that links to a page, so removing the page or taking it off the
 * site can say what it touches. An item switched off, or in a place that is off, counts too: it is still a link to mend.
 */
export async function menuPlacesOf(executor: DbExecutor, pageId: number): Promise<string[]> {
  const rows = await executor.select({ location: storefrontMenuItems.location }).from(storefrontMenuItems)
    .where(and(eq(storefrontMenuItems.targetPageId, pageId), eq(storefrontMenuItems.isDeleted, 0)));
  // in the order the menu builder shows its places
  const found = new Set(rows.map(r => r.location));
  return MENU_LOCATIONS.filter(location => found.has(location));
}

/**
 * v12 phase 10e: the collections of «کالکشن‌های سایت» whose «آشنایی بیشتر» leads to a page, by name, so removing the page
 * or taking it off the site can say that those links leave the site too (10e review)
 */
export async function collectionsLinkingTo(executor: DbExecutor, pageId: number): Promise<string[]> {
  const rows = await executor.select({ name: storefrontCollections.name }).from(storefrontCollections)
    .where(eq(storefrontCollections.morePageId, pageId)).orderBy(asc(storefrontCollections.name)).limit(50);
  return rows.map(row => row.name);
}

/**
 * Site design piece 12: the other pages (and «بستهٔ بخش‌ها») whose tiles lead to a page or a news item, in their draft or
 * their copy on the site, each named as what it is («صفحهٔ «…»», «بستهٔ «…»»); removing the target or taking it off the
 * site says those tiles lose their link (piece 12 review). The database only hands over the rows that name the id at all
 * (the JSON as text), and each is then read as the rules read it.
 */
export async function pagesLinkingTo(executor: DbExecutor, target: { pageId: number } | { newsId: number }): Promise<string[]> {
  const [key, id] = 'pageId' in target ? ['pageId', target.pageId] as const : ['newsId', target.newsId] as const;
  // jsonb as text writes `"pageId": 7`; the id is a whole number, so the pattern holds nothing but digits of it
  const names = `"${key}": ${Math.trunc(id)}([^0-9]|$)`;
  const rows = await executor.select({ id: storefrontPages.id, kind: storefrontPages.kind, title: storefrontPages.title, sections: storefrontPages.sections, published: storefrontPages.published })
    .from(storefrontPages)
    .where(and(
      eq(storefrontPages.isDeleted, 0), ne(storefrontPages.kind, 'home'), ...('pageId' in target ? [ne(storefrontPages.id, target.pageId)] : []),
      sql`(${storefrontPages.sections}::text ~ ${names} OR coalesce(${storefrontPages.published}::text, '') ~ ${names})`,
    ))
    .orderBy(asc(storefrontPages.id));
  return rows.filter((row) => {
    try {
      const links = [...pageSectionLinks(Array.isArray(row.sections) ? row.sections : []), ...pageSectionLinks(Array.isArray(row.published?.sections) ? row.published.sections : [])];
      return links.some(({ link }) => (key === 'pageId' ? link.kind === 'content' && link.pageId === id : link.kind === 'news' && link.newsId === id));
    } catch {
      // a row changed by hand into another shape names no link
      return false;
    }
  }).map(row => `${row.kind === 'block' ? 'بستهٔ' : 'صفحهٔ'} «${row.title}»`);
}

/**
 * v12 phase 10e: whether a slide's button or a banner of «صفحهٔ اصلی» (its draft, or its copy on the site) leads to a
 * page or a news item, so removing it or taking it off the site can say that the home page loses that link (10e review)
 */
export async function homeLinksTo(executor: DbExecutor, target: { pageId?: number; newsId?: number }): Promise<boolean> {
  const [home] = await executor.select({ sections: storefrontPages.sections, published: storefrontPages.published }).from(storefrontPages)
    .where(and(eq(storefrontPages.kind, 'home'), eq(storefrontPages.isDeleted, 0))).limit(1);
  if (!home) return false;
  try {
    const links = [...pageSectionLinks(Array.isArray(home.sections) ? home.sections : []), ...pageSectionLinks(Array.isArray(home.published?.sections) ? home.published.sections : [])];
    return links.some(({ link }) => (target.pageId !== undefined && link.pageId === target.pageId) || (target.newsId !== undefined && link.newsId === target.newsId));
  } catch {
    // a row changed by hand into another shape names no link
    return false;
  }
}
