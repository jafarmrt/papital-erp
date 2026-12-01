import { compactSearchText, normalizeSearchText } from '../search/searchText';

/**
 * Collections in bulk (owner request 2026-12-01, docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12): a collection is only
 * a name written on the products, so «ايرانشهر» (Arabic «ي») and «ایرانشهر» are two collections with two pages on the
 * site. These rules let every «کالکشن‌ها» field offer the names already in use and point out a name that looks like one
 * of them but is spelled otherwise. They only advise: what is typed is saved as typed.
 */

/** the separators of a «کالکشن‌ها» field, as `normalizeCollections` splits it */
const SEPARATORS = /[،,;\n]/;

/** The names typed in a «کالکشن‌ها» field, spaces folded, empty ones dropped */
export function typedCollections(text: string): string[] {
  return text.split(SEPARATORS).map(part => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** The name in use that `name` looks like but is not (other letters «ي/ی»، «ك/ک»، spacing, half-space or case), or null */
export function lookalikeCollection(name: string, inUse: readonly string[]): string | null {
  if (inUse.includes(name)) return null;
  const key = compactSearchText(name);
  if (!key) return null;
  return inUse.find(other => compactSearchText(other) === key) ?? null;
}

/** The names in use that hold the words being typed last in the field and are not in it yet, at most `limit` */
export function collectionHints(text: string, inUse: readonly string[], limit = 8): string[] {
  const parts = text.split(SEPARATORS);
  const typing = normalizeSearchText(parts[parts.length - 1] ?? '');
  if (!typing) return [];
  const already = new Set(typedCollections(parts.slice(0, -1).join('،')));
  return inUse.filter(name => !already.has(name) && name !== parts[parts.length - 1]?.trim() && normalizeSearchText(name).includes(typing)).slice(0, limit);
}

/** The field's text with the name being typed last replaced by `name`, ready for the next one */
export function withHint(text: string, name: string): string {
  const parts = text.split(SEPARATORS);
  const kept = typedCollections(parts.slice(0, -1).join('،'));
  return `${[...kept, name].join('، ')}، `;
}

/** The field's text with every look-alike name replaced by the name in use */
export function withNamesInUse(text: string, inUse: readonly string[]): string {
  return typedCollections(text).map(name => lookalikeCollection(name, inUse) ?? name).join('، ');
}
