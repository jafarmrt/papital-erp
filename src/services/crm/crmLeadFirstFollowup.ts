import type { DbTransaction } from '../../db/drizzle.js';
import { crmActivities, type crmLeads } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { crmTodayActivityDates, requireStorageDate } from '../../lib/storageDate.js';
import { LEAD_FOLLOWUP_TITLE, firstFollowupError } from '../../lib/crm/leadFollowup.js';
import { isClosedLead } from '../../lib/crm/leadProformaRule.js';
import { notifyFollowupAssignee } from './crmFollowupNotice.js';

export interface FirstFollowup {
  date: string;
  task: string;
}

/** The next follow-up sent with a new file, its day in ISO; null without one, and 422 before any write when it cannot be kept */
export function firstFollowupOf(input: { nextFollowUpDate?: string; nextFollowUpTask?: string; stage: string }): FirstFollowup | null {
  const task = (input.nextFollowUpTask ?? '').trim();
  const date = requireStorageDate(input.nextFollowUpDate, 'تاریخ پیگیری بعدی');
  const problem = firstFollowupError({ date, task, closed: isClosedLead({ stage: input.stage }) });
  if (problem) throw new ValidationError(problem, undefined, 'CRM_LEAD_FOLLOWUP');
  return date ? { date, task } : null;
}

/**
 * v12 evaluation: a new sales file may carry its next follow-up, kept as an activity of the file like any other (list,
 * reminder and notice), for the file's seller. Before, the form had no place for it and most files had none.
 */
export async function recordFirstFollowup(
  tx: DbTransaction, lead: typeof crmLeads.$inferSelect, followup: FirstFollowup, author: { id?: number | null; name: string }, nowIso: string,
): Promise<void> {
  const [act] = await tx.insert(crmActivities).values({
    leadId: lead.id,
    customerId: lead.customerId,
    type: 'task',
    title: LEAD_FOLLOWUP_TITLE,
    loggedBy: author.name,
    assignedTo: lead.assignedTo || '',
    assignedPersonnelId: lead.assignedPersonnelId,
    ...(await crmTodayActivityDates()),
    nextFollowUpDate: followup.date,
    nextFollowUpDateIso: followup.date,
    nextFollowUpTask: followup.task,
    isFollowUpCompleted: 0,
    createdAt: nowIso,
    isDeleted: 0,
  }).returning();
  await notifyFollowupAssignee(tx, act, author);
}
