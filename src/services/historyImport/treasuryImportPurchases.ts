import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents, historyImportPurchaseRefs } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { purchaseRefKeys } from '../../lib/historyImport/purchaseRef.js';
import { awaitedReceiptKey, type TreasuryImportRow, type TreasuryImportRowOutcome } from '../../lib/historyImport/treasuryHistoryImport.js';
import { toPersianDigits } from '../../utils.js';
import { liveNumberedReceipt } from '../accounting/treasury/purchaseAdvances.js';
import { readDocumentPayableAndSettled } from '../documents/documentRemainingAmount.js';

/**
 * v11 history import, tool 6, and v12 request 18: the purchases a supplier payment of the «هزینه‌ها» sheet names by the
 * supplier's invoice number («شماره مرجع-فاکتور»), and the payment made before its goods came in.
 */

/** The live purchase receipts the stock import recorded for a supplier and one supplier invoice number, oldest first, whatever their day */
async function purchaseReceiptsOfRef(tx: DbExecutor, supplierId: number, key: string): Promise<number[]> {
  const found = await tx.select({ id: documents.id }).from(historyImportPurchaseRefs)
    .innerJoin(documents, eq(documents.id, historyImportPurchaseRefs.documentId))
    .where(and(
      eq(historyImportPurchaseRefs.supplierId, supplierId),
      eq(historyImportPurchaseRefs.excelRef, key),
      eq(documents.partyId, supplierId),
      liveNumberedReceipt,
    ))
    .orderBy(asc(documents.date), asc(documents.id));
  return found.map(f => Number(f.id));
}

const refsText = (keys: readonly string[]) => toPersianDigits(keys.join('، '));

const UNKNOWN_REF = (keys: readonly string[]) =>
  `رسید خرید باز و ثبت‌شده‌ای با «شماره فاکتور مرجع» ${refsText(keys)} از این تأمین‌کننده در برنامه نیست (رسیدی با این شماره وارد نشده، یا باطل یا پیش‌نویس شده، یا تأمین‌کننده‌اش عوض شده است).`;

/** A supplier payment names a supplier invoice number no live purchase receipt of the supplier carries (tool 6) */
function unknownPurchaseRef(keys: readonly string[]): ValidationError {
  return new ValidationError(`${UNKNOWN_REF(keys)} هر خرید مواد باید در اکسل انبار یک ردیف «خرید جدید» داشته باشد که در «شماره فاکتور مرجع» همین عدد ستون «شماره مرجع-فاکتور» این ردیف را دارد (نه شمارهٔ سطر برگه)، و آن ماه انبار پیش از این وارد شده باشد؛ اگر این خرید به انبار نمی‌آید، شمارهٔ ستون «شماره مرجع-فاکتور» این ردیف را پاک کنید تا از قدیمی‌ترین بدهی این تأمین‌کننده کم شود.`, undefined, 'HISTORY_IMPORT_PURCHASE_REF_UNKNOWN');
}

/** Whether any of these documents still has something left to pay. */
async function anyLeftToPay(tx: DbExecutor, ids: number[]): Promise<boolean> {
  for (const id of ids) {
    const doc = await readDocumentPayableAndSettled(tx, id);
    if (doc && doc.payable.subtract(doc.settled.isNegative() ? 0 : doc.settled).subtract(doc.returned).round(4).greaterThan(0)) return true;
  }
  return false;
}

/** A supplier payment names a purchase whose receipts are already paid in full (tool 6). */
function paidPurchaseRef(key: string): ValidationError {
  return new ValidationError(`رسید خرید با «شماره فاکتور مرجع» ${toPersianDigits(key)} از این تأمین‌کننده پیش‌تر کامل پرداخت شده است؛ اگر این ردیف پرداخت دوباره یا پرداخت خرید دیگری است، عدد ستون «شماره مرجع-فاکتور» آن را درست کنید یا پاک کنید تا از قدیمی‌ترین بدهی این تأمین‌کننده کم شود.`, undefined, 'HISTORY_IMPORT_PURCHASE_REF_PAID');
}

/** Of these documents, the purchase receipts that carry a supplier invoice number of the stock import (tool 6). */
export async function receiptsWithPurchaseRef(tx: DbExecutor, ids: number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  const found = await tx.selectDistinct({ id: historyImportPurchaseRefs.documentId }).from(historyImportPurchaseRefs)
    .where(inArray(historyImportPurchaseRefs.documentId, ids));
  return new Set(found.map(f => Number(f.id)));
}

/** The purchases a payment row names: every number of its cell, the receipts they name in the cell's order, and the numbers with no receipt */
export interface NamedPurchases { refs: string[]; receipts: number[]; missing: string[] }

/**
 * One payment may pay several receipts («71+72»): they are settled in the cell's order, the oldest of a number first, also a
 * receipt dated after the payment. Null for a row that names no purchase. A number without a receipt may be a purchase that
 * has not come in: a rial payment then waits for the user's word on it (`receiptWait`); a payment of a foreign account
 * settles no purchase receipt, so it is refused.
 */
export async function namedPurchases(tx: DbExecutor, row: TreasuryImportRow, accountCurrency: string): Promise<NamedPurchases | null> {
  const refs = row.kind === 'payment' && row.partyType === 'supplier' && row.settleOldest ? purchaseRefKeys(row.purchaseRef) : [];
  if (refs.length === 0 || !row.partyId) return null;
  const receipts: number[] = [];
  const missing: string[] = [];
  for (const key of refs) {
    const ofKey = await purchaseReceiptsOfRef(tx, row.partyId, key);
    if (ofKey.length === 0) {
      missing.push(key);
      continue;
    }
    // a named purchase already paid in full would push this payment onto other documents unnoticed
    if (!(await anyLeftToPay(tx, ofKey))) throw paidPurchaseRef(key);
    for (const id of ofKey) if (!receipts.includes(id)) receipts.push(id);
  }
  if (missing.length > 0 && accountCurrency !== 'IRR') throw unknownPurchaseRef(missing);
  return { refs, receipts, missing };
}

/** What a payment waits for, and the message of a row that needs the user's word first */
interface ReceiptWait { awaitsReceipt: NonNullable<TreasuryImportRowOutcome['awaitsReceipt']>; waiting?: string }

/** Request 18: the user said the goods had not come in, and every number has its receipt by now: the row waits for a look at where the money goes */
export function receiptCameIn(purchases: NamedPurchases): ReceiptWait {
  return {
    awaitsReceipt: { refs: [], amount: '0' },
    waiting: `رسید خرید ${refsText(purchases.refs)} از پیش‌نمایش قبلی تا الان وارد شده است و این پول دیگر منتظر رسید نمی‌ماند. دوباره پیش‌نمایش بگیرید و ببینید روی چه سندهایی می‌نشیند.`,
  };
}

/**
 * Request 18: a payment with numbers no receipt has yet. It goes to the receipts it does name and the rest stays on account,
 * never on another debt of the supplier; the row waits until the user says that the goods of exactly these numbers have not
 * come in, so a mistyped number is not hidden.
 */
export function receiptWait(row: TreasuryImportRow, purchases: NamedPurchases, left: string): ReceiptWait {
  const awaitsReceipt = { refs: purchases.missing, amount: left };
  if (row.receiptAwaited === awaitedReceiptKey(purchases.missing)) return { awaitsReceipt };
  return {
    awaitsReceipt,
    waiting: `${UNKNOWN_REF(purchases.missing)} اگر کالای این خرید هنوز نرسیده، تیک زیر را بزنید. وگرنه شماره را درست کنید، یا اول انبار آن ماه را وارد کنید (در اکسل انبار، «شماره فاکتور مرجع» ردیف خرید باید عدد ستون «شماره مرجع-فاکتور» این ردیف باشد، نه شمارهٔ سطر برگه). اگر این خرید به انبار نمی‌آید، شماره را پاک کنید تا پول از قدیمی‌ترین بدهی این تأمین‌کننده کم شود.`,
  };
}
