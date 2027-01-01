import { isClosedLead, type LeadStageRef } from './leadProformaRule.js';
import { isFollowupOverdue } from './pipelineBoard.js';

/** v12 evaluation: the next follow-up of a new sales file, and the mark of an open file that nobody follows */

/** the title of the activity that holds the follow-up asked with a new file */
export const LEAD_FOLLOWUP_TITLE = 'پیگیری پرونده فروش';

/** Why this follow-up cannot be kept with a new file, or null; shared by the form and the server */
export function firstFollowupError(f: { date: string; task: string; closed: boolean }): string | null {
  if (!f.date && !f.task.trim()) return null;
  if (f.closed) return 'پرونده‌ای که بسته ساخته می‌شود پیگیری بعدی نمی‌گیرد.';
  return f.date ? null : 'برای پیگیری بعدی، تاریخ آن را هم انتخاب کنید.';
}

export interface LeadMark {
  key: 'followup_overdue' | 'no_followup' | 'close_overdue';
  label: string;
  hint: string;
}

const MARKS: Record<LeadMark['key'], LeadMark> = {
  followup_overdue: { key: 'followup_overdue', label: 'پیگیری عقب افتاده', hint: 'روز پیگیری بعدی این پرونده گذشته است' },
  no_followup: { key: 'no_followup', label: 'بی پیگیری', hint: 'این پرونده باز است و پیگیری بعدی ندارد' },
  close_overdue: { key: 'close_overdue', label: 'تاریخ بستن گذشته', hint: 'تاریخ پیش‌بینی بسته‌شدن این پرونده گذشته است' },
};

/** What an open sales file waits for; a closed or archived one waits for nothing */
export function leadMarks(
  lead: LeadStageRef & { nextFollowUpDate?: string | null; expectedCloseDate?: string | null },
  todayIso: string,
): LeadMark[] {
  if (isClosedLead(lead) || lead.status === 'archived') return [];
  const marks: LeadMark[] = [];
  if (!lead.nextFollowUpDate) marks.push(MARKS.no_followup);
  else if (isFollowupOverdue(lead.nextFollowUpDate, todayIso)) marks.push(MARKS.followup_overdue);
  // a day before today, by the rule of a follow-up
  if (isFollowupOverdue(lead.expectedCloseDate, todayIso)) marks.push(MARKS.close_overdue);
  return marks;
}
