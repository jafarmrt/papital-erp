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

/** 0 equal, 1 the amount, 2 starts with, 3 contains; on the main columns of a section, for the most specific text first */
export function matchRank(columns: readonly Searched[], { texts }: SectionSearch, amountMatch?: SQL): SQL {
  const equal = or(...columns.flatMap(column => texts.map(text => sql`${foldedSearchSql(column)} = ${text}`)));
  return sql`CASE WHEN ${equal} THEN 0 WHEN ${amountMatch ?? sql`false`} THEN 1
    WHEN ${anyLike(columns, texts.map(startsWithLikePattern), foldedSearchSql)} THEN 2 ELSE 3 END`;
}
