import type { DbExecutor } from '../../db/drizzle.js';
import type { crmLeads } from '../../db/schema.js';
import { ConflictError, ForbiddenError } from '../../errors/customErrors.js';
import { LOST_LEAD_KEEP_HINT, LOST_LEAD_PROFORMA_CODE, type LostLeadProformaDecision } from '../../lib/crm/lostLeadProforma.js';
import { INVOICE_VOID_PERMISSION } from '../../lib/permissions/documentPermissions.js';
import { permissionRequiredMessage } from '../../lib/permissions/permissionMessages.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { leadDocuments, type LeadDocument, type LeadDocumentActor } from './leadDocumentPort.js';

type Lead = typeof crmLeads.$inferSelect;

const OPEN_STATUSES = ['draft', 'proforma'];

/** What a user may cancel: any open proforma («حذف فاکتور»), or one of their own (`documents.create`) */
export interface ProformaCancelRights {
  any: boolean;
  own: boolean;
}

/** One rule for the window of the file, for closing it as lost and for `POST /documents/:id/cancel-proforma` */
async function mayCancelProforma(db: DbExecutor, documentId: number, userId: number | undefined, may: ProformaCancelRights): Promise<boolean> {
  return may.any || (may.own && await leadDocuments().isOwn(db, documentId, userId));
}

/**
 * The document the window of a sales file shows: its proforma, or the invoice of a won one. `canCancel` is for the person who
 * asks: the proforma is still open and theirs, or they may void any document (`POST /documents/:id/cancel-proforma`).
 */
export async function documentOfLead(
  db: DbExecutor, lead: Pick<Lead, 'proformaId'>, userId: number | undefined, may: ProformaCancelRights,
): Promise<(LeadDocument & { canCancel: boolean }) | null> {
  const document = lead.proformaId ? await leadDocuments().read(db, lead.proformaId) : null;
  if (!document) return null;
  const open = OPEN_STATUSES.includes(document.status);
  return { ...document, canCancel: open && await mayCancelProforma(db, document.id, userId, may) };
}

/** The open proforma of a sales file (a rejected one is a draft), or null: none, voided, or already an invoice */
export async function openProformaOfLead(db: DbExecutor, lead: Pick<Lead, 'hasProforma' | 'proformaId'>): Promise<LeadDocument | null> {
  if (Number(lead.hasProforma) !== 1 || !lead.proformaId) return null;
  const document = await leadDocuments().read(db, lead.proformaId);
  return document && OPEN_STATUSES.includes(document.status) ? document : null;
}

/**
 * The open proforma of a file that this save closes as lost, with the seller's answer about it; refused with 409 before any
 * write when the answer is missing. The lead is locked by the caller, and a finalize takes the lead first too, so the
 * proforma cannot become an invoice meanwhile. Before, the file closed, its proforma held its goods until a manager voided it,
 * and the next buyer's proforma was refused at the financial approval.
 */
export async function proformaOfLostLead(
  tx: DbExecutor, lead: Lead, targetStage: string, decision: LostLeadProformaDecision | undefined,
): Promise<{ document: LeadDocument; decision: LostLeadProformaDecision } | null> {
  if (targetStage !== 'lost' || lead.stage === 'lost') return null;
  const document = await openProformaOfLead(tx, lead);
  if (!document) return null;
  if (!decision) {
    throw new ConflictError(
      `پیش‌فاکتور شمارهٔ ${toPersianDigits(document.refNumber)} این پرونده هنوز باز است؛ مشخص کنید همراه پرونده لغو شود یا بماند.`,
      { leadId: lead.id, documentId: document.id, refNumber: document.refNumber }, LOST_LEAD_PROFORMA_CODE,
    );
  }
  return { document, decision };
}

/** The cancel that goes with a lost file; what stops it (money received on it, a site order) says that the file can be closed without it */
export async function cancelProformaOfLostLead(tx: DbExecutor, document: LeadDocument, actor: LeadDocumentActor, leadTitle: string): Promise<void> {
  try {
    await leadDocuments().cancel(tx, document.id, actor, `با ناموفق شدن پرونده فروش «${leadTitle}»`);
  } catch (err) {
    if (err instanceof ConflictError) err.message += ` ${LOST_LEAD_KEEP_HINT}`;
    throw err;
  }
}

/** A lost file cancels the proforma its user could cancel by itself; a colleague's is kept, or its cancel is refused before any write */
export async function assertMayCancelWithLead(tx: DbExecutor, document: LeadDocument, userId: number | undefined, may: ProformaCancelRights): Promise<void> {
  if (await mayCancelProforma(tx, document.id, userId, may)) return;
  throw new ForbiddenError(
    `پیش‌فاکتور شمارهٔ ${toPersianDigits(document.refNumber)} را همکار دیگری ثبت کرده است؛ «پیش‌فاکتور بماند» را انتخاب کنید یا از او بخواهید لغوش کند. ${permissionRequiredMessage([INVOICE_VOID_PERMISSION])}`,
    { permissions: [INVOICE_VOID_PERMISSION], documentId: document.id }, 'PROFORMA_CANCEL_NOT_OWN',
  );
}
