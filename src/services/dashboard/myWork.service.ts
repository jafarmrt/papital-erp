import { orm } from '../../db/drizzle.js';
import { voucherListAddress } from '../../lib/accounting/voucherList.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { followupListAddress } from '../../lib/crm/followupAddress.js';
import { DUE_CHEQUE_DAYS_AHEAD, MY_WORK_ROWS, type MyWorkKey, type MyWorkRow } from '../../lib/dashboard/myWork.js';
import { LATE_PROJECTS_PATH } from '../../lib/projects/projectList.js';
import { requisitionListAddress } from '../../lib/procurement/procurementLists.js';
import { chequeListAddress, UNSETTLED_CHEQUES_FILTER } from '../../lib/treasury/chequeList.js';
import { canReportTask, WORKSHOP_TO_REPORT_PATH } from '../../lib/workshop/workshopView.js';
import { logger } from '../../middleware/logger.js';
import { countOpenChequesDueBy } from '../accounting/treasury/dueCheques.js';
import { VoucherService } from '../accounting/voucher.service.js';
import { countDueFollowups } from '../crm/crmFollowups.js';
import { listReorderAlerts } from '../items/reorderAlerts.service.js';
import { countLateProjects } from '../projects/projectList.js';
import { countRequisitions } from '../procurement/requisitionList.js';
import { WorkflowEngineService } from '../workflow/workflowEngineService.js';
import { findLinkedPersonnel, workshopUserOf } from '../workshop/workshopAccess.js';
import { listMyTasks } from '../workshop/workshopTasks.js';

export interface MyWorkUser { id: number; role: string }
type Counted = Pick<MyWorkRow, 'path' | 'toSend'> & { count: number };

function daysAfter(isoDay: string, days: number): string {
  const day = new Date(`${isoDay}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

/** Each number is read by the rule of the list its address opens; null: the row does not concern this user */
export const COUNTS: Record<MyWorkKey, (user: MyWorkUser) => Promise<Counted | null>> = {
  approvals: async user => {
    const { pendingCount, toSendCount } = await WorkflowEngineService.getTaskStats({ userId: user.id, userRole: user.role });
    return { count: pendingCount, path: '/approval-inbox', ...(toSendCount ? { toSend: toSendCount } : {}) };
  },
  due_followups: async user => ({ count: await countDueFollowups(user.id), path: followupListAddress({ dueOnly: true, scope: 'mine' }) }),
  // the same number as the user's own adds nothing to the row above it
  team_followups: async user => {
    const [everyone, own] = await Promise.all([countDueFollowups(), countDueFollowups(user.id)]);
    return everyone === own ? null : { count: everyone, path: followupListAddress({ dueOnly: true, scope: 'all' }) };
  },
  late_projects: async () => ({ count: await countLateProjects(), path: LATE_PROJECTS_PATH }),
  draft_vouchers: async () => ({
    count: (await VoucherService.getJournalVouchers({ status: 'draft', limit: 1 })).total,
    path: voucherListAddress({ status: 'draft' }),
  }),
  due_cheques: async () => {
    const dueTo = daysAfter(await businessTodayIsoDate(), DUE_CHEQUE_DAYS_AHEAD);
    return { count: await countOpenChequesDueBy(dueTo, orm), path: chequeListAddress({ status: UNSETTLED_CHEQUES_FILTER, dueTo }) };
  },
  open_requisitions: async () => ({ count: await countRequisitions({ status: 'open' }, orm), path: requisitionListAddress('open') }),
  reorder_items: async () => ({ count: (await listReorderAlerts({})).length, path: '/reorder-alerts' }),
  workshop_tasks: async user => {
    // the system admin and a role with this key but no personnel file have no workshop work of their own
    if (!await findLinkedPersonnel(orm, user.id)) return null;
    const { tasks } = await listMyTasks(orm, workshopUserOf(user));
    return { count: tasks.filter(canReportTask).length, path: WORKSHOP_TO_REPORT_PATH };
  },
};

/** The rows among `keys`, in the card's order. A number that fails is null and never hides the others. */
export async function myWork(user: MyWorkUser, keys: ReadonlySet<MyWorkKey>, counts = COUNTS): Promise<MyWorkRow[]> {
  const rows = await Promise.all(MY_WORK_ROWS.filter(({ key }) => keys.has(key)).map(async ({ key, page }): Promise<MyWorkRow | null> => {
    try {
      const counted = await counts[key](user);
      return counted && { key, ...counted };
    } catch (err) {
      logger.error(`[my-work] ${key} could not be counted: ${err instanceof Error ? err.message : String(err)}`);
      return { key, count: null, path: page };
    }
  }));
  return rows.filter((row): row is MyWorkRow => row !== null);
}
