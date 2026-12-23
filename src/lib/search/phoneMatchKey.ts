import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { phoneMatchKey } from './phoneKey.js';

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export { phoneMatchKey };

/** The digits of a text in Latin, for reading and comparing only */
function phoneDigitsSql(text: AnyPgColumn): SQL<string> {
  return sql<string>`regexp_replace(translate(coalesce(${text}, ''), ${PERSIAN_DIGITS + ARABIC_DIGITS}, ${'01234567890123456789'}), '[^0-9]', '', 'g')`;
}

/**
 * The digits of a party's phone field and of its contact people's phones, each field apart, in one read of the row: a
 * number found in it is only a candidate (the digits may span two neighbouring numbers). Only a control character inside a number hides it.
 */
export function partyPhoneDigitsSql(phone: AnyPgColumn, contacts: AnyPgColumn): SQL<string> {
  const fields = sql`concat_ws(chr(31), ${phone}, jsonb_path_query_array(${contacts}, '$[*].phone')::text)`;
  return sql<string>`regexp_replace(translate(${fields}, ${PERSIAN_DIGITS + ARABIC_DIGITS}, ${'01234567890123456789'}), '[^0-9' || chr(31) || ']+', '', 'g')`;
}

/** همان کلید روی ستون تلفن در SQL (فقط برای خواندن و مقایسه) */
export function phoneMatchKeySql(column: AnyPgColumn): SQL<string> {
  const digits = phoneDigitsSql(column);
  return sql<string>`(CASE WHEN length(${digits}) >= 10 THEN right(${digits}, 10) ELSE ${digits} END)`;
}

/** OBS-R2-99: the fewest digits a search text needs to be matched as a phone number */
export const PHONE_SEARCH_MIN_DIGITS = 4;

/**
 * OBS-R2-99: the TD-296 phone key of a search text that looks like a phone number (only digits, spaces, «+», «-», «(»,
 * «)» and at least `PHONE_SEARCH_MIN_DIGITS` digits), without leading zeros so a part of the number matches inside the
 * stored key («0912 741» finds +98 912 741 2032); else null.
 */
export function phoneSearchKey(q: string): string | null {
  if (!/^[\d۰-۹٠-٩\s+\-()]+$/.test(q)) return null;
  const key = phoneMatchKey(q).replace(/^0+/, '');
  return key.length >= PHONE_SEARCH_MIN_DIGITS ? key : null;
}
