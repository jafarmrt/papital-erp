/**
 * v9.0.291 (TD-675، B16-11): یکسان‌سازی متن جست‌وجو، مشترک جست‌وجوی سراسری سرور و `SearchableSelect` مرورگر: حروف کوچک،
 * «ي»، «ى» و «ك» عربی به «ی» و «ک» فارسی، ارقام فارسی و عربی به لاتین. `SEARCH_FOLD_FROM` / `SEARCH_FOLD_TO` همین نگاشت برای
 * `translate()` در PostgreSQL است، پس متن ذخیره‌شده و متن جست‌وجو یک‌جور سنجیده می‌شوند.
 */
export const SEARCH_FOLD_FROM = 'يكى۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩آأإةۀ\u200c';
export const SEARCH_FOLD_TO = 'یکی01234567890123456789اااهه ';

// v11 phase 6.3p (U8): «آ», «أ» and «إ» are «ا», «ة» and «ۀ» are «ه» (as the account picker read them) and the zero-width
// non-joiner is a space, so «ارامش» finds «آرامش» and «می‌خواهم» finds «می خواهم». Both strings keep one character per
// position (the SQL `translate()` maps them pairwise).
const FOLD = new Map<string, string>(Array.from(SEARCH_FOLD_FROM).map((ch, i) => [ch, Array.from(SEARCH_FOLD_TO)[i]]));

// PostgreSQL text never holds NUL (SQLSTATE 22021), so a search or filter carrying one drops it here, never in the SQL side
const NUL_CHARS = /\u0000/g;

/** the text without NUL characters, for a filter value sent to SQL as is */
export function withoutNul(value: string): string {
  return value.replace(NUL_CHARS, '');
}

// full review, package 9: a code inside a label or a message is wrapped in direction marks (`codeInText`), which nobody types
// and a copied code may bring along
const DIRECTION_MARKS = /[\u2066\u2069]/g;

export function normalizeSearchText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return withoutNul(Array.from(String(value).toLowerCase(), ch => FOLD.get(ch) ?? ch).join('')).replace(DIRECTION_MARKS, '').trim();
}

/**
 * TD-1321 (review of v10.2.14): a compact search for names, the rule the personnel page used in the browser before its list
 * was paged (`normalizePersianText`): on top of `normalizeSearchText`, «ة» and «ۀ» are «ه», and spaces, the zero-width
 * non-joiner and other zero-width marks, «-» and «_» are dropped, so «علی زاده», «علیزاده» and «علی‌زاده» are one search.
 * `compactFoldedSearchSql` applies the same rule to a column.
 */
export const SEARCH_COMPACT_FOLD_FROM = 'ةۀ';
export const SEARCH_COMPACT_FOLD_TO = 'هه';
export const SEARCH_COMPACT_DROP = ' \t\n\r\u00a0\u200b\u200c\u200d\u200e\u200f\ufeff_-';
const COMPACT_DROP = new RegExp(`[${SEARCH_COMPACT_DROP}]+`, 'g');
const COMPACT_FOLD = new Map<string, string>(
  Array.from(SEARCH_COMPACT_FOLD_FROM).map((ch, i) => [ch, Array.from(SEARCH_COMPACT_FOLD_TO)[i]]),
);

export function compactSearchText(value: unknown): string {
  return Array.from(normalizeSearchText(value), ch => COMPACT_FOLD.get(ch) ?? ch).join('').replace(COMPACT_DROP, '');
}

/**
 * v11 phase 6.3p (U8): the one test a list filtered in the browser uses for its search box. The search text and every
 * field go through `normalizeSearchText`, as the server lists do in SQL (`foldedSearchSql`), so «0912…», «۰۹۱۲…», «كريمي»
 * and «کریمی» find the same rows on every screen. An empty search matches every row.
 */
export function searchMatches(search: unknown, ...fields: unknown[]): boolean {
  const q = normalizeSearchText(search);
  if (!q) return true;
  return fields.some(field => normalizeSearchText(field).includes(q));
}

/**
 * v11 phase 6.3p (U8, review): `searchMatches` under `compactSearchText`, for a pick list of names written with separators
 * (the account picker): «ملت جاری» finds «بانک ملت - جاری», as `normalizePersianText` did there before.
 */
export function compactSearchMatches(search: unknown, ...fields: unknown[]): boolean {
  const q = compactSearchText(search);
  if (!q) return true;
  return fields.some(field => compactSearchText(field).includes(q));
}
