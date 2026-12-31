import type { DbExecutor } from '../../db/drizzle.js';
import type { crmLeads } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { LOST_LEAD_PROFORMA_CODE, type LostLeadProformaDecision } from '../../lib/crm/lostLeadProforma.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { leadDocuments, type LeadDocument } from './leadDocumentPort.js';

type Lead = typeof crmLeads.$inferSelect;

const OPEN_STATUSES = ['draft', 'proforma'];

/**
 * The document the window of a sales file shows: its proforma, or the invoice of a won one. `canCancel` is for the person who
 * asks: the proforma is still open and theirs, or they may void any document (`POST /documents/:id/cancel-proforma`).
 */
export async function documentOfLead(
  db: DbExecutor, lead: Pick<Lead, 'proformaId'>, userId: number | undefined, may: { any: boolean; own: boolean },
): Promise<(LeadDocument & { canCancel: boolean }) | null> {
  const document = lead.proformaId ? await leadDocuments().read(db, lead.proformaId) : null;
  if (!document) return null;
  const open = OPEN_STATUSES.includes(document.status);
  return { ...document, canCancel: open && (may.any || (may.own && await leadDocuments().isOwn(db, document.id, userId))) };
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
