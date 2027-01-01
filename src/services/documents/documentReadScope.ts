import { eq, inArray, type SQL } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { documents } from '../../db/schema.js';
import { SALES_AMOUNT_DOCUMENT_TYPES, showsCost, withoutAmounts } from '../../lib/transactions/documentAmounts.js';
import { ForbiddenError } from '../../errors/customErrors.js';
import { can } from '../../middleware/authorize.js';
import { READ_PERMISSIONS } from '../../lib/recordReadPermissions.js';

type Reader = { role?: string } | undefined;

/**
 * v9.0.140 (TD-890، تصمیم ت۱۰ الف مدل مجوز): فهرست و پرونده اسناد با مجوز بخش اسناد باز است؛ صفحه انبارگردانی
 * (`audit.view`، `READ_PERMISSIONS.stockCountDocuments`) فقط سندهای شمارش و انتقال خودش را می‌خواند، نه فاکتور و رسید و
 * حواله. پیش‌تر مجوز انبارگردانی، انبار و ارتباط با مشتری کل فهرست اسناد را با مبالغ باز می‌کرد.
 */
export const STOCK_COUNT_PAGE_DOCUMENT_TYPES: readonly string[] = ['audit', 'transfer'];

/** null یعنی همه نوع‌ها؛ وگرنه فقط نوع‌های صفحه انبارگردانی */
export async function readableDocumentTypes(
  user: { role?: string } | undefined,
  sectionKeys: readonly string[],
): Promise<readonly string[] | null> {
  return await can(user, ...sectionKeys) ? null : STOCK_COUNT_PAGE_DOCUMENT_TYPES;
}

export function assertDocumentTypeReadable(types: readonly string[] | null, type: string | null | undefined): void {
  if (types === null || (type && types.includes(type))) return;
  throw new ForbiddenError(
    'دیدن این سند مجوز بخش اسناد را می‌خواهد؛ مجوز انبارگردانی فقط سندهای شمارش و انتقال را نشان می‌دهد.',
    undefined,
    'DOCUMENT_TYPE_NOT_READABLE',
  );
}

interface ReadDocument { type?: string | null; items?: readonly object[] | null; settlements?: unknown; allocations?: unknown }

/** v12: the documents of a list or record with the amounts their reader may see (`documentAmounts.ts`) */
export async function documentsForReader<T extends ReadDocument>(user: Reader, docs: readonly T[]): Promise<T[]> {
  if (!docs.some(doc => showsCost(doc.type)) || await can(user, ...READ_PERMISSIONS.documentCosts)) return [...docs];
  return docs.map(doc => (showsCost(doc.type) ? withoutAmounts(doc) : doc));
}

/** v12: whether a document is still unpaid is one of its amounts, so «سررسید گذشته» finds those whose amounts the reader sees */
export async function unpaidReadableBy(user: Reader): Promise<SQL | undefined> {
  return await can(user, ...READ_PERMISSIONS.documentCosts) ? undefined : inArray(documents.type, [...SALES_AMOUNT_DOCUMENT_TYPES]);
}

/**
 * v12: an edit writes the lines with their amounts, so whoever does not get those does not edit the document. Its type never
 * changes, so it is read before the transaction; a missing document is answered by the edit itself.
 */
export async function assertMayEditDocumentAmounts(user: Reader, documentId: number): Promise<void> {
  if (await can(user, ...READ_PERMISSIONS.documentCosts)) return;
  const [doc] = await orm.select({ type: documents.type }).from(documents).where(eq(documents.id, documentId));
  if (!doc || !showsCost(doc.type)) return;
  throw new ForbiddenError('ویرایش این سند دسترسی «مشاهده کالاها و موجودی» را هم می‌خواهد، چون مبلغ‌هایش با آن دیده می‌شود.', undefined, 'DOCUMENT_AMOUNTS_NOT_READABLE');
}

/**
 * v9.0.335 (TD-781، تصمیم ت۸ الف بسته ۸): ردیف‌های خزانهٔ سند (شماره تراکنش، روش، شماره پیگیری، حساب بانکی، شرح) فقط به
 * خوانندگان خزانه (`READ_PERMISSIONS.treasuryTransactions`) داده می‌شود؛ دیگر خوانندگان سند فقط مبلغ پرداخت‌شده، مانده و
 * وضعیت تسویه را می‌گیرند. پیش‌تر انباردار و هر خواننده دیگر سند جزئیات دریافت‌ها را می‌دید.
 */
export async function documentForReader<T extends ReadDocument>(user: Reader, doc: T): Promise<T> {
  const [shown] = await documentsForReader(user, [doc]);
  // v11 phase 6.1t (M11): the parts of receipts and cheques name their treasury rows and cheques, so the same readers only
  return await can(user, ...READ_PERMISSIONS.treasuryTransactions) ? shown : { ...shown, settlements: undefined, allocations: undefined };
}
