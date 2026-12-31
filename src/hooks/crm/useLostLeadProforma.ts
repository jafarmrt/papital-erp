import type { LostLeadProformaDecision } from '../../lib/crm/lostLeadProforma';
import { isProformaExpired, takesValidUntil } from '../../lib/documents/proformaValidity';
import { isReservingDocument } from '../../lib/documents/reservingDocuments';
import { getTodayIsoDate } from '../../utils';
import { useCrmLeadDetailQuery } from '../queries/useCrmQueries';

export interface LostLeadProforma {
  /** the file has an open proforma to ask about; true until the server said otherwise (an invoice, or cancelled meanwhile) */
  asks: boolean;
  /** the goods of the proforma are held now: not after its last valid day, nor for a rejected one that is a draft; null when not known */
  holdsGoods: boolean | null;
  /** this user may cancel it (their own, or «حذف فاکتور»); null until the server said so */
  mayCancel: boolean | null;
  /** what the save sends: the seller's pick, else cancel, and always keep for who may not cancel; null until it is known */
  answer: LostLeadProformaDecision | null;
}

/** v12 evaluation: the open proforma of a file that is being closed as lost, as `GET /crm/leads/:id` answers for this user; pass null when nothing is asked */
export function useLostLeadProforma(leadId: number | null, picked: LostLeadProformaDecision | null): LostLeadProforma {
  const { data, isFetching } = useCrmLeadDetailQuery(leadId);
  if (leadId === null || !data || isFetching) return { asks: leadId !== null, holdsGoods: null, mayCancel: null, answer: picked };
  const { document } = data.lead;
  // the file has a proforma that this user may not read: they may not cancel it either
  if (!document && Number(data.lead.hasProforma) === 1) return { asks: true, holdsGoods: null, mayCancel: false, answer: 'keep' };
  if (!document || !takesValidUntil(document.type, document.status)) return { asks: false, holdsGoods: false, mayCancel: null, answer: null };
  const mayCancel = document.canCancel;
  return { asks: true, holdsGoods: isReservingDocument(document.type, document.status) && !isProformaExpired(document, getTodayIsoDate()), mayCancel, answer: mayCancel ? picked ?? 'cancel' : 'keep' };
}
