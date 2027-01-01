import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents, purchaseCorrectionLines, purchaseCorrections, salesCorrectionLines, salesCorrections, treasuryTransactions } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { showsCost } from '../../lib/transactions/documentAmounts.js';
import { COUNT_DOCUMENT_TYPE } from '../../lib/documents/purchaseCorrection.js';
import { PURCHASE_RETURN_TYPE } from '../../lib/documents/purchaseReturn.js';
import { fin } from '../../lib/financialDecimal.js';
import { formatPersianNumber } from '../../utils/persianNumber.js';
import { domainEventBus } from '../events/domainEventBus.js';
import { DomainEventType, type InvoiceEventPayload } from '../events/domainEvents.js';
import { OutboxService } from '../events/outboxService.js';
import { documentEventAmounts } from './documentEventAmount.js';
import { fetchLiveAllocations } from './documentAllocations.js';
import { formatCurrencyLabel } from '../../utils/formatters.js';

/**
 * v9.0.271 (TD-773، تصمیم ت۴ «الف» بسته ۸): سندی که وابسته زنده دارد باطل نمی‌شود و پاسخ ۴۰۹ وابسته‌ها را نام می‌برد.
 * کاربر اول برگشت را باطل می‌کند. `deleteDocument` این را پس از قفل سند و پیش از هر نوشتن صدا می‌زند؛ برگشت قطعی تازه
 * همان فاکتور را در `assertReturnWithinSold` قفل می‌کند، پس هم‌زمانش یا این‌جا دیده می‌شود یا پس از ابطال رد می‌شود، و
 * برگشت پیش‌نویسی که هم‌زمان ساخته شود با فاکتور باطل نهایی نمی‌شود (`assertReturnableInvoice`).
 *
 * پیش‌تر ابطال فاکتوری که برگشت فعال داشت پذیرفته می‌شد: برگشت به فاکتور باطل اشاره می‌کرد، کالای برگشتی دو بار به انبار
 * برمی‌گشت (رسید ۱۰، فروش ۵، برگشت ۲، ابطال: موجودی ۱۲) و مشتری بابت خریدی که دیگر نبود بستانکار می‌ماند.
 *
 * v9.0.272 (TD-779، همان تصمیم): دریافت یا پرداخت زنده خزانه که به سند وصل است هم ابطال را رد می‌کند؛ کاربر آن را در خزانه
 * «علی‌الحساب» می‌کند یا به سند دیگری وصل می‌کند (`relinkTreasuryDocument`) یا باطل می‌کند. پیش‌تر فاکتور تسویه‌شده بی
 * هشدار باطل می‌شد، دریافت به سند باطل وصل می‌ماند و فاکتور جایگزین همان مبلغ را «پرداخت‌نشده» نشان می‌داد. ثبت دریافت
 * تازه و انتقال دریافت هر دو سند را `FOR SHARE` قفل می‌کنند (`assertTreasuryDocumentLink`)، پس پس از ابطال رد می‌شوند.
 */

const STATUS_TITLES: Record<string, string> = { draft: 'پیش‌نویس', proforma: 'پیش‌فاکتور', final: 'قطعی' };

export interface VoidDependentReturn {
  id: number;
  type: string;
  refNumber: string | null;
  status: string | null;
}

/** برگشت‌های ابطال‌نشده این سند (از فروش برای فاکتور، از خرید برای رسید؛ هر وضعیتی)، به ترتیب ثبت */
export async function activeReturnsOf(tx: DbExecutor, documentId: number): Promise<VoidDependentReturn[]> {
  return tx
    .select({ id: documents.id, type: documents.type, refNumber: documents.refNumber, status: documents.status })
    .from(documents)
    .where(and(eq(documents.returnOfDocumentId, documentId), eq(documents.isDeleted, 0)))
    .orderBy(asc(documents.id));
}

export async function assertVoidHasNoReturns(tx: DbExecutor, doc: { id: number; refNumber: string | null }): Promise<void> {
  const returns = await activeReturnsOf(tx, doc.id);
  if (returns.length === 0) return;
  const listed = returns
    .map(r => `«${r.refNumber || r.id}» (${STATUS_TITLES[r.status ?? ''] ?? r.status ?? '-'})`)
    .join('، ');
  throw new ConflictError(
    `سند «${doc.refNumber || doc.id}» برگشت از ${returns.some(r => r.type === PURCHASE_RETURN_TYPE) ? 'خرید' : 'فروش'} ابطال‌نشده دارد و باطل نمی‌شود: ${listed}. اول این برگشت‌ها را باطل کنید.`,
    { returns },
    'DOCUMENT_HAS_ACTIVE_RETURNS',
  );
}

/**
 * v12: a receipt or purchase whose price is corrected now is not voided: its own voucher and Kardex rows hold the old price,
 * so the void would leave the correction behind in the supplier's account, the stock and the cost of what left. Corrected back
 * to the price it was issued with, it is voided as before. The same goes for a cost beside the price, until it is taken back,
 * and for the cost that goods found at a stock count were given, until it is set back to zero. A sales invoice has its own check.
 */
export async function assertVoidHasNoPriceCorrection(tx: DbExecutor, doc: { id: number; type: string; refNumber: string | null }): Promise<void> {
  if (doc.type === 'invoice') return assertVoidHasNoSalesCorrection(tx, doc);
  const [net] = await tx.select({
    price: sql<string>`COALESCE(SUM(ABS(line.amount) + ABS(line.goods)) FILTER (WHERE line.kind = 'price'), 0)::text`,
    cost: sql<string>`COALESCE(SUM(ABS(line.goods)) FILTER (WHERE line.kind = 'cost'), 0)::text`,
  }).from(tx.select({
    kind: sql<string>`${purchaseCorrections.kind}`.as('kind'),
    amount: sql<string>`SUM(${purchaseCorrectionLines.amount})`.as('amount'), goods: sql<string>`SUM(${purchaseCorrectionLines.goodsRial})`.as('goods'),
  }).from(purchaseCorrectionLines)
    .innerJoin(purchaseCorrections, eq(purchaseCorrections.id, purchaseCorrectionLines.correctionId))
    .where(eq(purchaseCorrections.documentId, doc.id))
    .groupBy(purchaseCorrectionLines.documentItemId, purchaseCorrections.kind).as('line'));
  if (!fin(net?.cost ?? 0).isZero()) {
    throw new ConflictError(
      `روی سند «${doc.refNumber || doc.id}» هزینهٔ خرید (مثل کرایه) ثبت شده است و باطل نمی‌شود. اول آن هزینه را در صفحهٔ همین سند، «هزینه‌های خرید»، لغو کنید.`,
      { documentId: doc.id }, 'DOCUMENT_HAS_PURCHASE_COST',
    );
  }
  if (fin(net?.price ?? 0).isZero()) return;
  if (doc.type === COUNT_DOCUMENT_TYPE) {
    throw new ConflictError(
      `کالای پیداشدهٔ شمارش «${doc.refNumber || doc.id}» بها گرفته است و سند باطل نمی‌شود. اول در صفحهٔ همین شمارش، «بهای کالای پیداشده»، بها را صفر کنید و بعد سند را باطل کنید.`,
      { documentId: doc.id }, 'DOCUMENT_HAS_PRICE_CORRECTION',
    );
  }
  throw new ConflictError(
    `قیمت سند «${doc.refNumber || doc.id}» بعد از ورود کالا اصلاح شده است و باطل نمی‌شود. اول در صفحهٔ همین سند، «اصلاح بهای خرید»، قیمت‌ها را به قیمت خود سند برگردانید.`,
    { documentId: doc.id }, 'DOCUMENT_HAS_PRICE_CORRECTION',
  );
}

/**
 * v12 request 9: the same for a sales invoice whose price is corrected now: the void takes back the voucher the invoice was
 * issued with, and would leave the difference on the customer. Put back to its first prices, it is voided as before; its
 * corrections stay in the books and the reports, where they are nothing together.
 */
async function assertVoidHasNoSalesCorrection(tx: DbExecutor, doc: { id: number; refNumber: string | null }): Promise<void> {
  const byLine = tx.select({
    gross: sql<string>`SUM(${salesCorrectionLines.grossAmount})`.as('gross'), discount: sql<string>`SUM(${salesCorrectionLines.discountAmount})`.as('discount'),
  }).from(salesCorrectionLines)
    .innerJoin(salesCorrections, eq(salesCorrections.id, salesCorrectionLines.correctionId))
    .where(eq(salesCorrections.documentId, doc.id))
    .groupBy(salesCorrectionLines.documentItemId).as('line');
  const [lines] = await tx.select({ left: sql<string>`COALESCE(SUM(ABS(line.gross) + ABS(line.discount)), 0)::text` }).from(byLine);
  const [vat] = await tx.select({ left: sql<string>`COALESCE(SUM(${salesCorrections.vatAmount}), 0)::text` }).from(salesCorrections).where(eq(salesCorrections.documentId, doc.id));
  if (fin(lines?.left ?? 0).isZero() && fin(vat?.left ?? 0).isZero()) return;
  throw new ConflictError(
    `قیمت فاکتور «${doc.refNumber || doc.id}» بعد از صدور اصلاح شده است و باطل نمی‌شود. اول در صفحهٔ همین فاکتور، «اصلاح قیمت فروش»، قیمت‌ها را به قیمت خود فاکتور برگردانید.`,
    { documentId: doc.id }, 'DOCUMENT_HAS_SALES_CORRECTION',
  );
}

export interface VoidDependentTreasuryRow {
  id: number;
  transactionNumber: string;
  type: string;
  amount: unknown;
  currency: string | null;
}

/** دریافت‌ها و پرداخت‌های زنده خزانه که به این سند وصل‌اند: کامل، حذف‌نشده و خودشان معکوس ابطال نیستند */
export async function liveTreasuryRowsOf(tx: DbExecutor, documentId: number): Promise<VoidDependentTreasuryRow[]> {
  return tx
    .select({
      id: treasuryTransactions.id,
      transactionNumber: treasuryTransactions.transactionNumber,
      type: treasuryTransactions.type,
      amount: treasuryTransactions.amount,
      currency: treasuryTransactions.currency,
    })
    .from(treasuryTransactions)
    .where(and(
      eq(treasuryTransactions.documentId, documentId),
      eq(treasuryTransactions.isDeleted, 0),
      eq(treasuryTransactions.status, 'completed'),
      isNull(treasuryTransactions.reversalOfId),
    ))
    .orderBy(asc(treasuryTransactions.id));
}

/**
 * v10.0.141 (TD-1203): فهرست ردیف‌های خزانه در پیام رد ابطال؛ ارز با نام فارسی (`formatCurrencyLabel`)، نه کد خام «IRR».
 * v12: `withAmounts` false names the rows only (`showsCost`).
 */
export function treasuryRowsListText(rows: ReadonlyArray<Pick<VoidDependentTreasuryRow, 'transactionNumber' | 'type' | 'amount' | 'currency'>>, withAmounts = true): string {
  return rows
    .map(r => `«${r.transactionNumber}» (${r.type === 'payment' ? 'پرداخت' : 'دریافت'}${withAmounts ? ` ${formatPersianNumber(Number(r.amount) || 0, 4)} ${formatCurrencyLabel(r.currency || 'IRR')}` : ''})`)
    .join('، ');
}

/**
 * v11 phase 6.1t (M11): a live part of a receipt, payment or cheque put on this document with others holds the void too;
 * the way out is the same window that made it («نشاندن روی فاکتورها» of the treasury row or the cheque). v12: a document that is
 * not a sale names what holds it without the amounts (`src/lib/transactions/documentAmounts.ts`).
 */
export async function assertVoidHasNoTreasuryRows(tx: DbExecutor, doc: { id: number; type: string; refNumber: string | null }): Promise<void> {
  const withAmounts = !showsCost(doc.type);
  const rows = await liveTreasuryRowsOf(tx, doc.id);
  // v12 colleague sales: the «تسویه از حساب جاری» of an invoice goes with its void (`syncRunningAccountSettlement`)
  const parts = (await fetchLiveAllocations(tx, [doc.id])).filter(p => p.source !== 'running_account');
  if (rows.length === 0 && parts.length === 0) return;
  const ofColleague = parts.filter(p => p.source === 'colleague_expense');
  if (ofColleague.length > 0) {
    // v12 request 20: that voucher debits the supplier for this very receipt, so its money can't be put on account
    throw new ConflictError(
      `سند «${doc.refNumber || doc.id}» با پول همکار پرداخت شده است و باطل نمی‌شود: ${ofColleague.map(p => `${p.status} (${formatPersianNumber(p.amount, 4)})`).join('، ')}. اول آن خرید را در خزانه، «هزینهٔ پرداختی همکار»، ابطال کنید.`,
      { allocations: ofColleague.map(p => ({ id: p.id, source: p.source, sourceId: p.sourceId, amount: p.amount })) },
      'DOCUMENT_PAID_BY_COLLEAGUE',
    );
  }
  const listed = [
    ...(rows.length > 0 ? [treasuryRowsListText(rows, withAmounts)] : []),
    ...parts.map(p => `سهم ${p.source === 'cheque' ? 'چک' : 'تراکنش'} «${p.sourceNumber}»${withAmounts ? ` (${formatPersianNumber(p.amount, 4)})` : ''}`),
  ].join('، ');
  throw new ConflictError(
    `سند «${doc.refNumber || doc.id}» دریافت یا پرداخت خزانه دارد و باطل نمی‌شود: ${listed}. اول هر کدام را در خزانه «علی‌الحساب» کنید، به سند دیگری وصل کنید یا باطل کنید؛ سهم دریافت یا چک را از «نشاندن روی فاکتورها» همان ردیف بردارید.`,
    {
      treasuryRows: rows.map(r => ({ ...r, amount: withAmounts ? Number(r.amount) || 0 : null })),
      allocations: parts.map(p => ({ id: p.id, source: p.source, sourceId: p.sourceId, sourceNumber: p.sourceNumber, amount: withAmounts ? p.amount : null })),
    },
    'DOCUMENT_HAS_TREASURY_ROWS',
  );
}

/** v10.0.229 (TD-931): نوع و شماره سند و کاربر ابطال برای رویداد گردش معکوس انبار */
export interface VoidReversalContext { documentType?: string; documentRef: string; user: string }

/**
 * v10.0.229 (TD-931، P5-S-08، تصمیم ت۱۱ «بله»): ابطال فاکتور یا پیش‌فاکتور فروش رویداد `InvoiceVoided` را در outbox همان
 * تراکنش ابطال می‌نویسد، با مبلغ‌های سند پیش از ابطال (سطرها هنوز زنده‌اند) و نام ذخیره‌شده خریدار. پیش‌تر ابطال هیچ
 * رویدادی نمی‌نوشت، پس قانون یا وب‌هوکی که ثبت فاکتور را می‌شنید از ابطال آن بی‌خبر می‌ماند. نوع و شماره (`REV-…`) سند و کاربر
 * ابطال را برای رویداد گردش معکوس هر ردیف کاردکس (`applyStockReversal`) برمی‌گرداند.
 */
export async function recordVoidEvents(
  tx: DbExecutor,
  doc: { id: number; type: string | null; status: string | null; refNumber: string | null; buyerName: string | null; currency: string | null },
  user: string,
): Promise<VoidReversalContext> {
  const context = { documentType: doc.type ?? undefined, documentRef: `REV-${doc.refNumber || doc.id}`, user };
  if (doc.type !== 'invoice' && doc.type !== 'proforma') return context;
  const lines = await tx.select({ id: documentItems.id }).from(documentItems)
    .where(and(eq(documentItems.documentId, doc.id), eq(documentItems.isDeleted, 0)));
  const event = domainEventBus.createEvent<InvoiceEventPayload>(
    DomainEventType.INVOICE_VOIDED,
    'Document',
    String(doc.id),
    {
      documentId: doc.id,
      refNumber: String(doc.refNumber ?? doc.id),
      docType: doc.type,
      ...await documentEventAmounts(tx, doc.id),
      buyerName: doc.buyerName || '',
      currency: doc.currency || 'IRR',
      itemCount: lines.length,
      status: doc.status || '',
    },
    { userName: user },
  );
  await OutboxService.saveToOutbox(tx, event);
  return context;
}
