import { and, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { crmLeads, documents, personnel } from '../../db/schema.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { nextVersion } from '../../lib/occHelper.js';
import { takesSeller, type DocumentSellerOption } from '../../lib/transactions/documentSeller.js';
import { assertRecordVersion } from '../recordVersion.js';
import { documentAuditSnapshot, type DocumentAuditChange } from './documentAudit.js';

/**
 * v12 evaluation: the seller of a sales document (`documents.seller_personnel_id`), chosen on its form or put on a recorded one.
 * Without a choice, the personnel its sales file is assigned to. It moves no amount, stock or voucher.
 */

/** The seller a request names: null for none, `undefined` when the request does not say */
export function documentSellerInput(docType: string, raw: unknown): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || String(raw).trim() === '') return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError('فروشندهٔ انتخاب‌شده معتبر نیست.', undefined, 'DOCUMENT_SELLER_INVALID');
  if (!takesSeller(docType)) throw new ValidationError('فروشنده فقط روی فاکتور و پیش‌فاکتور فروش ثبت می‌شود.', { docType }, 'DOCUMENT_SELLER_TYPE');
  return id;
}

/** A seller of the personnel list; one who left is taken too, since an older invoice may be theirs */
async function assertSeller(tx: DbExecutor, personnelId: number): Promise<void> {
  const [row] = await tx.select({ id: personnel.id }).from(personnel).where(and(eq(personnel.id, personnelId), eq(personnel.isDeleted, 0))).for('key share');
  if (!row) throw new ValidationError('فروشندهٔ انتخاب‌شده در فهرست پرسنل نیست.', { personnelId }, 'DOCUMENT_SELLER_INVALID');
}

/** The live personnel a sales file is assigned to, or null */
async function sellerOfLead(tx: DbExecutor, leadId: number | null | undefined): Promise<number | null> {
  if (!leadId) return null;
  const [lead] = await tx.select({ id: personnel.id }).from(crmLeads)
    .innerJoin(personnel, and(eq(personnel.id, crmLeads.assignedPersonnelId), eq(personnel.isDeleted, 0)))
    .where(eq(crmLeads.id, leadId)).for('key share', { of: personnel });
  return lead?.id ?? null;
}

/** The seller a document is stored with: the one asked for, else the one it has, else that of its sales file */
export async function documentSeller(
  tx: DbExecutor, docType: string, doc: { requested: number | null | undefined; stored?: number | null; leadId?: number | null },
): Promise<number | null> {
  if (!takesSeller(docType)) return null;
  if (doc.requested === undefined) return doc.stored ?? sellerOfLead(tx, doc.leadId);
  if (doc.requested !== null && doc.requested !== doc.stored) await assertSeller(tx, doc.requested);
  return doc.requested;
}

/** Changes the seller of a recorded document (`null`: none) */
export async function updateDocumentSeller(tx: DbExecutor, id: number, sellerId: unknown, expectedVersion?: number): Promise<DocumentAuditChange> {
  const [doc] = await tx.select().from(documents).where(and(eq(documents.id, id), eq(documents.isDeleted, 0))).for('update');
  if (!doc) throw new NotFoundError('سند مورد نظر یافت نشد.');
  assertRecordVersion(doc, expectedVersion, `سند ${doc.refNumber || id}`);
  const next = await documentSeller(tx, doc.type, { requested: documentSellerInput(doc.type, sellerId) ?? null, stored: doc.sellerPersonnelId });
  const before = await documentAuditSnapshot(tx, id);
  if (next === doc.sellerPersonnelId) return { before, after: before };
  await tx.update(documents).set({ sellerPersonnelId: next, version: nextVersion(doc.version) }).where(eq(documents.id, id));
  return { before, after: await documentAuditSnapshot(tx, id) };
}

/** The names of sellers by personnel id, one who was deleted since included */
export async function sellerNames(db: DbExecutor, ids: ReadonlyArray<number | null>): Promise<Map<number, string>> {
  const asked = [...new Set(ids.filter((id): id is number => id !== null))];
  if (asked.length === 0) return new Map();
  const rows = await db.select({ id: personnel.id, name: personnel.fullName }).from(personnel).where(inArray(personnel.id, asked));
  return new Map(rows.map(row => [row.id, row.name]));
}

/** Who the filters of the document list and the sales report choose from: the sellers named on recorded sales documents */
export async function documentSellerOptions(db: DbExecutor): Promise<DocumentSellerOption[]> {
  return db.selectDistinct({ id: personnel.id, name: personnel.fullName }).from(documents)
    .innerJoin(personnel, eq(personnel.id, documents.sellerPersonnelId))
    .where(eq(documents.isDeleted, 0)).orderBy(personnel.fullName, personnel.id);
}
