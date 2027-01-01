import type { CRMLead } from '../../types';
import { leadMarks, type LeadMark } from '../../lib/crm/leadFollowup';

const TONE: Record<LeadMark['key'], string> = {
  followup_overdue: 'bg-rose-50 text-rose-700 border-rose-200',
  close_overdue: 'bg-rose-50 text-rose-700 border-rose-200',
  no_followup: 'bg-amber-50 text-amber-800 border-amber-200',
};

/** v12 evaluation: what an open sales file waits for, on its card in the funnel and its row in the list */
export function LeadMarks({ lead, todayIso }: { lead: CRMLead; todayIso: string }) {
  const marks = leadMarks(lead, todayIso);
  if (marks.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {marks.map(mark => (
        <span key={mark.key} data-lead-mark={mark.key} title={mark.hint} className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold ${TONE[mark.key]}`}>
          {mark.label}
        </span>
      ))}
    </span>
  );
}
