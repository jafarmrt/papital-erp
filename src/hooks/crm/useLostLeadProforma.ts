import type { LostLeadProformaDecision } from '../../lib/crm/lostLeadProforma';
import { useCrmLeadDetailQuery } from '../queries/useCrmQueries';

export interface LostLeadProforma {
  /** this user may cancel it (their own, or «حذف فاکتور»); null until the server said so */
  mayCancel: boolean | null;
  /** what the save sends: the seller's pick, else cancel, and always keep for who may not cancel; null until it is known */
  answer: LostLeadProformaDecision | null;
}

/** v12 evaluation: the open proforma of a file that is being closed as lost, as `GET /crm/leads/:id` answers for this user; pass null when nothing is asked */
export function useLostLeadProforma(leadId: number | null, picked: LostLeadProformaDecision | null): LostLeadProforma {
  const { data, isFetching } = useCrmLeadDetailQuery(leadId);
  if (leadId === null || !data || isFetching) return { mayCancel: null, answer: picked };
  const mayCancel = data.lead.document?.canCancel === true;
  return { mayCancel, answer: mayCancel ? picked ?? 'cancel' : 'keep' };
}
