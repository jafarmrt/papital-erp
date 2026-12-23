import { and, desc, eq, inArray, notExists, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents, items, purchaseCorrectionLines } from '../../db/schema.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { documentTypeTitle } from '../../lib/documents/documentTypeTitles.js';
import { formatPersianNumber } from '../../utils.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import type { HealthCheckTestResult } from '../../types.js';

/**
 * v12 (rule 4.4): the final receipts and purchases with a line that has no price and was never said to be donated goods. Until
 * v12 a purchase order could be issued and delivered without a price: the goods entered stock at their average cost of that day,
 * the same value went to the donated-goods income, and the supplier was owed nothing. The server refuses such a line today; the
 * recorded ones are only listed, for the owner to say which goods were really free. Nothing is changed. A line leaves the list
 * once «اصلاح بهای خرید» gave it its price or said that it was really free (`purchase_correction_lines`).
 */
export interface ZeroPriceReceiptLine {
  id: number;
  documentId: number;
  docType: string;
  refNumber: string;
  date: string;
  supplierName: string;
  itemName: string;
  itemCode: string;
  itemUnit: string;
  quantity: number;
}

const LISTED_LINES = 200;

/** Zero after the line's own discount, as the stock entry reads it (`netLineUnitPrice`) */
const FREE_LINE = sql`COALESCE(${documentItems.unitPrice}, 0) * ${documentItems.quantity} - COALESCE(${documentItems.discount}, 0) <= 0`;

export async function findZeroPriceReceiptLines(db: DbExecutor): Promise<{ count: number; listed: ZeroPriceReceiptLine[] }> {
  const unsaid = and(
    eq(documents.isDeleted, 0), eq(documents.status, 'final'), inArray(documents.type, ['receipt', 'purchase']),
    eq(documentItems.isDeleted, 0), eq(documentItems.donated, 0), FREE_LINE,
    notExists(db.select({ one: sql`1` }).from(purchaseCorrectionLines).where(eq(purchaseCorrectionLines.documentItemId, documentItems.id))),
  );
  const [total] = await db.select({ count: sql<number>`COUNT(*)::int` }).from(documentItems)
    .innerJoin(documents, eq(documentItems.documentId, documents.id)).where(unsaid);
  const rows = await db.select({
    id: documentItems.id, documentId: documents.id, docType: documents.type, refNumber: documents.refNumber, date: documents.date,
    supplierName: documents.buyerName, itemName: items.name, itemCode: items.code, itemUnit: items.unit, quantity: documentItems.quantity,
  }).from(documentItems)
    .innerJoin(documents, eq(documentItems.documentId, documents.id))
    .innerJoin(items, eq(documentItems.itemId, items.id))
    .where(unsaid)
    .orderBy(desc(documents.date), desc(documentItems.id))
    .limit(LISTED_LINES);
  return {
    count: Number(total?.count ?? 0),
    listed: rows.map(row => ({ ...row, supplierName: row.supplierName ?? '', itemName: row.itemName ?? '', itemCode: row.itemCode ?? '', itemUnit: row.itemUnit ?? '' })),
  };
}

export function buildZeroPriceReceiptHealthTest({ count, listed }: { count: number; listed: ZeroPriceReceiptLine[] }): HealthCheckTestResult {
  return {
    id: 'zero_price_receipts',
    category: 'documents',
    title: 'رسید و خرید بی‌بها',
    description: 'ردیفی از رسید یا خرید قطعی که قیمتش صفر است و «کالای اهدایی» نخورده است. چنین کالایی با میانگین موزون بهای همان روز وارد انبار شده، ارزشش به «درآمد کالای اهدایی» رفته و بدهی به تأمین‌کننده ثبت نشده است. این فهرست چیزی را عوض نمی‌کند',
    status: count > 0 ? 'warning' : 'healthy',
    scoreImpact: 0,
    count,
    message: count > 0
      ? `${toPersianDigits(count)} ردیف رسید یا خرید با قیمت صفر ثبت شده است. بها و بدهی کالایی که خریداری شده ثبت نشده است: سند را در صفحهٔ «فاکتورها» باز کنید و با «اصلاح بهای خرید» قیمت درست را بنویسید، حتی اگر کالا مصرف شده باشد. اگر کالا واقعاً رایگان بوده، همان‌جا «واقعاً رایگان بوده» را بزنید تا از این فهرست بیرون برود.`
      : 'رسید یا خریدی با قیمت صفر که «کالای اهدایی» نخورده باشد پیدا نشد.',
    items: listed.map(line => ({
      id: String(line.id),
      code: `${documentTypeTitle(line.docType, 'سند خرید')} ${toPersianDigits(line.refNumber)}`,
      title: `${line.itemName} (${toPersianDigits(line.itemCode)})`,
      subtitle: line.supplierName || 'بی تأمین‌کننده',
      date: line.date,
      details: `${formatPersianNumber(line.quantity, 4)} ${line.itemUnit} در تاریخ ${toPersianDigits(isoToJalaliDate(line.date) || line.date)} با قیمت صفر وارد انبار شده است.`,
    })),
    metrics: { zeroPriceReceiptLines: count },
  };
}
