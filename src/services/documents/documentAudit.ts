import { and, asc, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents } from '../../db/schema.js';
import { computeAuditDiff, logActivity } from '../../lib/auditLogger.js';
import type { ConversionSide } from '../../lib/documents/itemConversion.js';
import { fin } from '../../lib/financialDecimal.js';
import { DOCUMENT_TYPE_TITLES } from '../../lib/documents/documentTypeTitles.js';
import { toPersianDigits } from '../../utils/persianNumber.js';

/**
 * v9.0.337 (TD-785، یافته B08-16): ردیف ممیزی سند از خود پایگاه‌داده و درون همان تراکنش تغییر. پیش‌تر ثبت بدنه درخواست را
 * «پس از» می‌نوشت (نه نوع، وضعیت و شماره ذخیره‌شده)، ویرایش «پیش از» نداشت، تغییر یادداشت سند قطعی ردیفی نمی‌نوشت، ابطال
 * دو ردیف `DELETE` داشت و همه پس از commit نوشته می‌شدند.
 */

export interface DocumentAuditLine {
  itemId: number;
  quantity: string;
  unitPrice: string;
  discount: string;
  /** v12: only on a line whose discount was made from a percent */
  discountPercent?: string;
  location: string;
  /** v12: only on a line the user confirmed as donated goods */
  donated?: true;
  /** v12: only on a line of a conversion of goods */
  conversionSide?: ConversionSide;
  /** v12: only on a line written in the second unit of its item */
  enteredQuantity?: string;
  enteredUnit?: string;
}

export interface DocumentAuditSnapshot {
  id: number;
  docType: string;
  refNumber: string;
  refFiscalYear: number | null;
  status: string;
  date: string;
  /** v12: the payment due day; left out when the document has none */
  dueDate?: string;
  /** v12: the paper invoice number; left out when the document has none */
  paperNumber?: string;
  /** v12: the percent discount of the whole document and its seller; left out when it has none */
  discountPercent?: string;
  sellerPersonnelId?: number;
  validUntil?: string;
  partyId: number | null;
  buyerName: string;
  buyerPhone: string;
  buyerCity: string;
  buyerAddress: string;
  currency: string;
  exchangeRate: string | null;
  vatPercent: string;
  vatAmount: string;
  serviceChargeAmount: string;
  /** v12: the extra cost of a conversion of goods; left out when there is none */
  conversionExtraCost?: string;
  notes: string;
  projectId: number | null;
  crmLeadId: number | null;
  returnOfDocumentId: number | null;
  attachments: Array<{ id: string; name: string }>;
  version: number;
  items: DocumentAuditLine[];
}

/** پیش و پس از یک تغییر سند (`null`: سند نبود یا تغییری رخ نداد) */
export interface DocumentAuditChange {
  before: DocumentAuditSnapshot | null;
  after: DocumentAuditSnapshot | null;
}

/** کاربر و نشانی IP درخواست، برای ردیف ممیزی‌ای که سرویس درون تراکنش خود می‌نویسد */
export interface DocumentAuditActor {
  userId?: number;
  username?: string;
  userFullName?: string;
  ipAddress?: string;
}

/** ابطال از مسیر کاربر: همان یک ردیف `DELETE` سرویس، با کاربر درخواست و شرح افزوده (مانند آزاد شدن پرونده فروش) */
export interface DocumentVoidAudit {
  actor?: DocumentAuditActor;
  note?: string;
  /** v12: this void is for an open proforma only; a document that became an invoice meanwhile is refused (`openProformaGuard.ts`) */
  openOnly?: { version?: number };
}

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));
const optionalText = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const optionalId = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));

/** سند و ردیف‌های فعالش همان‌گونه که در پایگاه‌داده است (مبلغ‌ها متن دقیق، بی گرد کردن) */
export async function documentAuditSnapshot(db: DbExecutor, docId: number): Promise<DocumentAuditSnapshot | null> {
  const [doc] = await db.select().from(documents).where(eq(documents.id, docId));
  if (!doc) return null;
  const lines = await db.select({
    itemId: documentItems.itemId, quantity: documentItems.quantity, unitPrice: documentItems.unitPrice,
    discount: documentItems.discount, discountPercent: documentItems.discountPercent, location: documentItems.location, donated: documentItems.donated,
    conversionSide: documentItems.conversionSide, enteredQuantity: documentItems.enteredQuantity, enteredUnit: documentItems.enteredUnit,
  }).from(documentItems)
    .where(and(eq(documentItems.documentId, docId), eq(documentItems.isDeleted, 0)))
    .orderBy(asc(documentItems.id));
  return {
    id: doc.id,
    docType: doc.type,
    refNumber: text(doc.refNumber),
    refFiscalYear: optionalId(doc.refFiscalYear),
    status: text(doc.status),
    date: text(doc.date),
    ...(doc.dueDate ? { dueDate: doc.dueDate } : {}),
    ...(doc.paperNumber ? { paperNumber: doc.paperNumber } : {}),
    ...(doc.discountPercent !== null ? { discountPercent: text(doc.discountPercent) } : {}),
    ...(doc.sellerPersonnelId !== null ? { sellerPersonnelId: doc.sellerPersonnelId } : {}),
    ...(doc.validUntil ? { validUntil: doc.validUntil } : {}),
    partyId: optionalId(doc.partyId),
    buyerName: text(doc.buyerName),
    buyerPhone: text(doc.buyerPhone),
    buyerCity: text(doc.buyerCity),
    buyerAddress: text(doc.buyerAddress),
    currency: text(doc.currency || 'IRR'),
    exchangeRate: optionalText(doc.exchangeRate),
    vatPercent: text(doc.vatPercent ?? 0),
    vatAmount: text(doc.vatAmount ?? 0),
    serviceChargeAmount: text(doc.serviceChargeAmount ?? 0),
    ...(doc.conversionExtraCost.isZero() ? {} : { conversionExtraCost: text(doc.conversionExtraCost) }),
    notes: text(doc.notes),
    projectId: optionalId(doc.projectId),
    crmLeadId: optionalId(doc.crmLeadId),
    returnOfDocumentId: optionalId(doc.returnOfDocumentId),
    attachments: (Array.isArray(doc.attachments) ? doc.attachments : []).map(a => ({ id: text(a?.id), name: text(a?.name ?? a?.fileName) })),
    version: Number(doc.version),
    items: lines.map(line => ({
      itemId: line.itemId,
      quantity: text(line.quantity),
      unitPrice: text(line.unitPrice ?? 0),
      discount: text(line.discount ?? 0),
      ...(line.discountPercent !== null ? { discountPercent: text(line.discountPercent) } : {}),
      location: text(line.location),
      ...(line.donated === 1 ? { donated: true as const } : {}),
      ...(line.conversionSide ? { conversionSide: line.conversionSide } : {}),
      ...(line.enteredUnit ? { enteredQuantity: text(line.enteredQuantity), enteredUnit: line.enteredUnit } : {}),
    })),
  };
}

/** جزئیات ممیزی یک تغییر: پیش، پس و فقط فیلدهای تغییرکرده (نسخه که با هر نوشتن جلو می‌رود تغییر شمرده نمی‌شود) */
export function documentAuditDetails(
  before: DocumentAuditSnapshot | null,
  after: DocumentAuditSnapshot | null,
): { before: DocumentAuditSnapshot | null; after: DocumentAuditSnapshot | null; changes: Record<string, { before: unknown; after: unknown }> } {
  const { diff } = computeAuditDiff(
    (before ?? {}) as unknown as Record<string, unknown>,
    (after ?? {}) as unknown as Record<string, unknown>,
    ['version'],
  );
  return { before, after, changes: diff };
}

/** خلاصه ردیف‌های ذخیره‌شده برای شرح ردیف ممیزی ثبت */
export function documentLineSummary(snapshot: DocumentAuditSnapshot | null): { totalLines: number; totalQty: string; hasDiscounts: boolean } {
  const lines = snapshot?.items ?? [];
  return {
    totalLines: lines.length,
    totalQty: lines.reduce((sum, line) => sum.add(line.quantity), fin(0)).toString(),
    hasDiscounts: lines.some(line => fin(line.discount).isPositive()),
  };
}

/**
 * TD-943 (P5-M10): the CREATE row of a document another service records inside its own transaction (the production
 * receipt of a project delivery), with the stored document as `POST /documents` writes it; before, such a receipt had no
 * CREATE row and the activity log never showed who recorded it.
 */
export async function logDocumentCreated(
  tx: DbExecutor,
  actor: DocumentAuditActor & { req?: unknown },
  documentId: number,
  context: { note: string; details?: Record<string, unknown> },
): Promise<void> {
  const after = await documentAuditSnapshot(tx, documentId);
  // the same title table as `POST /documents`, so the audit entity names stay classified (TD-522)
  const title = DOCUMENT_TYPE_TITLES[after?.docType ?? ''] || 'سند انبار';
  const summary = documentLineSummary(after);
  await logActivity({
    tx,
    req: actor.req,
    userId: actor.userId,
    username: actor.username,
    userFullName: actor.userFullName,
    action: 'CREATE',
    entity: title,
    entityId: documentId,
    description: `ثبت ${title} جدید به شماره "${after?.refNumber ?? ''}" (${toPersianDigits(summary.totalLines)} قلم کالا) ${context.note}`,
    details: { after, ...summary, ...(context.details ?? {}) },
  });
}
