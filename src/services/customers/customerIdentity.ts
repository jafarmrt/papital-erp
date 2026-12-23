import { and, asc, eq, ne, or, sql, type SQL } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { customers } from '../../db/schema.js';
import { ADVISORY_LOCK_KEYS } from '../../lib/advisoryLock.js';
import { BadRequestError } from '../../errors/customErrors.js';
import { customerNameKey, namesakeCustomerName, numberKey, PartyIndex, partyPhoneKeys, phoneNumbersOf } from '../../lib/customers/partyMatch.js';
import { SHARED_NUMBER_NOTE } from '../../lib/customers/separateParty.js';
import { partyPhoneDigitsSql } from '../../lib/search/phoneMatchKey.js';
import { compactFoldedSearchSql } from '../../lib/search/searchSql.js';
import { compactSearchText } from '../../lib/search/searchText.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { phoneMatchKey } from '../woocommerce/phoneMatchKey.js';
import { containsLikePattern } from '../../lib/sqlLike.js';

type CustomerRow = typeof customers.$inferSelect;

/**
 * v9.0.7 (TD-419، تصمیم مالک محصول ت۳ الف): تلفن طرف حساب با کلید تطبیق `phoneMatchKey` (TD-296) سنجیده می‌شود، در
 * ارتباط با مشتری، فرم طرف حساب و درون‌ریزی اکسل، همان‌طور که ووکامرس از v8.0.40 می‌سنجد. پیش‌تر برابری دقیق رشته بود و
 * `09121234567`، `0912 123 4567` و `+989121234567` سه طرف حساب جدا می‌ساختند.
 *
 * Full review fixes, package 8: a party that may hold one of these numbers, in its phone field or at a contact person. It
 * only narrows the rows (the digits may span two neighbouring numbers); `partyPhoneKeys` decides.
 */
function mayHoldNumber(keys: ReadonlySet<string>): SQL | undefined {
  if (keys.size === 0) return undefined;
  return sql`${partyPhoneDigitsSql(customers.phone, customers.contacts)} LIKE ANY(ARRAY[${sql.join([...keys].map(key => sql`${containsLikePattern(key)}`), sql`, `)}]::text[])`;
}

/**
 * The active parties that hold any of these numbers. A party whose whole field reads as the number comes first (the only
 * match there was before several numbers of one field counted, so an older order keeps finding the same party), then the
 * lowest id.
 */
export async function findActiveCustomersByPhoneKeys(keys: ReadonlySet<string>, db: DbExecutor, excludeId?: number): Promise<CustomerRow[]> {
  if (keys.size === 0) return [];
  const conditions = [eq(customers.isDeleted, 0), mayHoldNumber(keys)];
  if (excludeId !== undefined) conditions.push(ne(customers.id, excludeId));
  const rows = await db.select().from(customers).where(and(...conditions)).orderBy(asc(customers.id));
  const holders = rows.filter(row => [...partyPhoneKeys(row)].some(key => keys.has(key)));
  const whole = (row: CustomerRow) => keys.has(phoneMatchKey(row.phone));
  return [...holders.filter(whole), ...holders.filter(row => !whole(row))];
}

/** نخستین طرف حساب فعال با همین شماره (هر شماره‌ای که دارد)، جز excludeId */
export async function findActiveCustomerByPhone(phone: string | null | undefined, db: DbExecutor = orm, excludeId?: number): Promise<CustomerRow | undefined> {
  return (await findActiveCustomersByPhoneKeys(partyPhoneKeys({ phone }), db, excludeId))[0];
}

/** Held to the end of the transaction, so what a party save checked is still true when it writes (TD-419) */
export async function lockPartyIdentity(db: DbExecutor): Promise<void> {
  await db.execute(sql`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_KEYS.PARTY_PHONE_AND_NAME}::bigint)`);
}

type PartyNumbers = Parameters<typeof partyPhoneKeys>[0];

/**
 * No other party holds a number this one is given: every number of the field and of the contact people, not only the last
 * one. What the party had before stays its own, so an older number shared by two parties never stops an edit.
 */
export async function assertPartyNumbersAvailable(party: PartyNumbers, db: DbExecutor, before?: { id: number } & PartyNumbers): Promise<void> {
  const had = before ? partyPhoneKeys(before) : new Set<string>();
  const added = new Set([...partyPhoneKeys(party)].filter(key => !had.has(key)));
  if (added.size === 0) return;
  await lockPartyIdentity(db);
  const [taken] = await findActiveCustomersByPhoneKeys(added, db, before?.id);
  if (!taken) return;
  const theirs = partyPhoneKeys(taken);
  const people = Array.isArray(party.contacts) ? party.contacts as Array<{ phone?: unknown } | null> : [];
  const shared = [party.phone, ...people.map(c => c?.phone)].flatMap(field => phoneNumbersOf(String(field ?? '')))
    .find(number => added.has(numberKey(number)) && theirs.has(numberKey(number)));
  throw new BadRequestError(`طرف حساب «${taken.name}» با همین شماره تلفن${shared ? ` (${toPersianDigits(shared)})` : ''} قبلاً ثبت شده است.`);
}

/** The live parties a name or a phone may point to, as the one rule of `partyMatch.ts` reads them */
export async function findPartyCandidates(who: { name: string; phone?: string | null }, db: DbExecutor): Promise<PartyIndex<CustomerRow>> {
  const spelling = compactSearchText(who.name);
  const keys = partyPhoneKeys({ phone: who.phone });
  const conditions = [
    // the name of a namesake made separate too, so a new party that would take it is told so
    ...(customerNameKey(who.name) ? [who.name, ...phoneNumbersOf(who.phone).map(number => namesakeCustomerName(who.name, number))].map(customerNameKeyCondition) : []),
    spelling ? sql`${compactFoldedSearchSql(customers.name)} = ${spelling}` : undefined,
    mayHoldNumber(keys),
    // a party whose notes leave one of these numbers with its holder: the caller compares the number (`sharedNumberKeys`)
    keys.size ? sql`${customers.notes} LIKE ${containsLikePattern(SHARED_NUMBER_NOTE)}` : undefined,
  ];
  if (!conditions.some(Boolean)) return new PartyIndex<CustomerRow>([]);
  return new PartyIndex(await db.select().from(customers).where(and(eq(customers.isDeleted, 0), or(...conditions))).orderBy(asc(customers.id)));
}

/**
 * v9.0.8 (TD-420، تصمیم مالک محصول ت۳ الف): دو طرف حساب فعال هم‌نام نمی‌شوند. کلید `lower(btrim(name))` است (نامی که
 * فقط در حروف بزرگ و کوچک یا فاصله ابتدا و انتها فرق دارد همان نام است، مثل درون‌ریزی اکسل). مهاجرت 0052 ایندکس یکتای
 * جزئی uq_customers_name_active را فقط روی داده بدون نام تکراری می‌سازد و بازرس سلامت مالی تکراری‌ها را فهرست می‌کند.
 * پیش‌تر بررسی و درج بی قفل و قید بود و درخواست‌های هم‌زمان با یک نام دو طرف حساب می‌ساختند.
 */
export const CUSTOMER_NAME_UNIQUE_INDEX = 'uq_customers_name_active';

/** همان کلید ایندکس، برای مقایسه در حافظه */
export { customerNameKey, namesakeCustomerName };

export function customerNameKeyCondition(name: string): SQL {
  return sql`lower(btrim(${customers.name})) = lower(btrim(${String(name)}::text))`;
}

/** نخستین طرف حساب فعال (کمترین شناسه) با همین نام، جز excludeId */
export async function findActiveCustomerByName(name: string, db: DbExecutor = orm, excludeId?: number): Promise<CustomerRow | undefined> {
  if (!customerNameKey(name)) return undefined;
  const conditions = [eq(customers.isDeleted, 0), customerNameKeyCondition(name)];
  if (excludeId !== undefined) conditions.push(ne(customers.id, excludeId));
  const [row] = await db.select().from(customers).where(and(...conditions)).orderBy(asc(customers.id)).limit(1);
  return row;
}

/**
 * v12 phase 8e: the first active customer (lowest id) whose email matches this key (lower case, trimmed); none for ''.
 * A site order proven only by an email code finds its customer this way, never by its unproven phone.
 */
export async function findActiveCustomerByEmailKey(emailKey: string, db: DbExecutor): Promise<CustomerRow | undefined> {
  if (!emailKey) return undefined;
  const [row] = await db.select().from(customers)
    .where(and(eq(customers.isDeleted, 0), sql`lower(btrim(${customers.email})) = ${emailKey}`)).orderBy(asc(customers.id)).limit(1);
  return row;
}

export const CUSTOMER_NAME_TAKEN_MESSAGE = 'طرف حساب با این نام قبلاً ثبت شده است.';

export async function assertCustomerNameAvailable(name: string, db: DbExecutor = orm, excludeId?: number): Promise<void> {
  if (await findActiveCustomerByName(name, db, excludeId)) throw new BadRequestError(CUSTOMER_NAME_TAKEN_MESSAGE);
}

/** خطای 23505 روی ایندکس uq_customers_name_active (Drizzle خطای pg را در `cause` می‌پیچد) */
export function isCustomerNameUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 3; e = (e as { cause?: unknown }).cause, depth++) {
    const pg = e as { code?: unknown; constraint?: unknown };
    if (pg.code === '23505' && pg.constraint === CUSTOMER_NAME_UNIQUE_INDEX) return true;
  }
  return false;
}

/** پنجره رقابتی بین بررسی و نوشتن: نقض ایندکس همان پیام فارسی نام تکراری می‌شود؛ هر خطای دیگر دست‌نخورده برمی‌گردد */
export async function guardCustomerName<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    throw isCustomerNameUniqueViolation(err) ? new BadRequestError(CUSTOMER_NAME_TAKEN_MESSAGE) : err;
  }
}
