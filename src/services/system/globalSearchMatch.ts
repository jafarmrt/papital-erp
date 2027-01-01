import { and, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { SearchAmount, SectionSearch } from '../../lib/search/globalSearchQuery.js';
import { compactFoldedSearchSql, foldedSearchSql } from '../../lib/search/searchSql.js';
import { compactSearchText } from '../../lib/search/searchText.js';
import { containsLikePattern, startsWithLikePattern } from '../../lib/sqlLike.js';

/** the conditions and the order shared by the sections of the global search */

type Searched = AnyColumn | SQL;

function anyLike(columns: readonly Searched[], patterns: readonly string[], fold: (column: Searched) => SQL): SQL {
  return or(...columns.flatMap(column => patterns.map(pattern => sql`${fold(column)} LIKE ${pattern}`))) as SQL;
}

/** one of the columns holds one of the texts */
export function matchesAny(columns: readonly Searched[], texts: readonly string[]): SQL {
  return anyLike(columns, texts.map(containsLikePattern), foldedSearchSql);
}

/** as `matchesAny`, with spaces and dashes dropped on both sides: names and account, card and Sheba numbers */
export function matchesCompact(columns: readonly Searched[], texts: readonly string[]): SQL | undefined {
  const compact = texts.map(compactSearchText).filter(Boolean);
  return compact.length > 0 ? anyLike(columns, compact.map(containsLikePattern), compactFoldedSearchSql) : undefined;
}

/** equal as the screens show them: whole rials, three decimals of a foreign currency */
export const sameRial = (value: Searched, amount: string | null): SQL => sql`round(${value}, 0) = round(${amount}::numeric, 0)`;
export const sameForeign = (value: Searched, amount: string | null): SQL => sql`round(${value}, 3) = round(${amount}::numeric, 3)`;

/** a record's own amount equals the searched one: rials for a rial record, the number itself for a foreign one */
export function amountEquals(column: Searched, currency: Searched | null, amount: SearchAmount | null): SQL | undefined {
  if (!amount) return undefined;
  const rial = amount.rial === null ? undefined : sameRial(column, amount.rial);
  if (currency === null) return rial ?? sql`false`;
  const code = sql`upper(coalesce(nullif(btrim(${currency}), ''), 'IRR'))`;
  const isRial = sql`${code} IN ('IRR', 'ریال')`;
  return or(
    rial && and(isRial, rial),
    amount.foreign === null ? undefined : and(
      sql`NOT (${isRial})`, sameForeign(column, amount.foreign),
      amount.currency === null ? undefined : sql`${code} = ${amount.currency}`,
    ),
  );
}

/** one of the columns holds the phrase; one that ends with a number not as the start of a longer one («فاکتور ۱۱۰» is not in «فاکتور ۱۱۰۳») */
function holdsPhrase(columns: readonly Searched[], phrase: string): SQL {
  const pattern = phrase.replace(/[^\p{L}\p{N}\s]/gu, '\\$&') + (/\d$/.test(phrase) ? '(?!\\d)' : '');
  return or(...columns.map(column => sql`${foldedSearchSql(column)} ~ ${pattern}`)) as SQL;
}

/**
 * 0 a main column equals a text, 1 any searched column holds the whole phrase typed («فاکتور ۱۱۰» in a note, before every record
 * that only holds 110), 2 the amount, 3 a main column starts with a text, 4 contains.
 */
export function matchRank(main: readonly Searched[], searched: readonly Searched[], { texts }: SectionSearch, amountMatch?: SQL): SQL {
  const equal = or(...main.flatMap(column => texts.map(text => sql`${foldedSearchSql(column)} = ${text}`)));
  const phrase = texts.length > 1 ? holdsPhrase(searched, texts[texts.length - 1]) : sql`false`;
  return sql`CASE WHEN ${equal} THEN 0 WHEN ${phrase} THEN 1 WHEN ${amountMatch ?? sql`false`} THEN 2
    WHEN ${anyLike(main, texts.map(startsWithLikePattern), foldedSearchSql)} THEN 3 ELSE 4 END`;
}
