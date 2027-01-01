import { pageAccessRule, passesGate, type ViewerAccess } from '../permissions/pageAccess';
import { SALES_REPORT_PERMISSION } from '../permissions/reportPermissions';
import { WORKFLOW_EXECUTE_PERMISSIONS } from '../permissions/workflowPermissions';
import { WORKSHOP_SELF_PERMISSION } from '../permissions/workshopPermissions';
import { toPersianDigits } from '../../utils/persianNumber';

/**
 * Full review fixes, package 8: «کار امروز من» on the dashboard, the shared contract of `GET /dashboard/my-work` and its
 * card. A row is work somebody waits for: one number and the page where it is done. A user gets a row when their role
 * holds a key that finishes the work (`doneWith`) and opens the page; a reader of a list gets no row of it. Drafts wait for the
 * user who approves them, open requisitions for the one who approves or rejects them, and an item at its reorder point for
 * the one who receives stock or asks for a purchase. v12: `alsoWith` names a second key group: the follow-ups of everyone are
 * for who does follow-ups and reads the sales of the whole shop, and a late project is for who plans the projects.
 */
export const MY_WORK_ROWS = [
  { key: 'approvals', page: '/approval-inbox', doneWith: WORKFLOW_EXECUTE_PERMISSIONS, label: 'مورد منتظر تأیید شما' },
  { key: 'due_followups', page: '/crm', doneWith: ['crm.manage'], label: 'پیگیری امروز و معوق خودتان' },
  { key: 'team_followups', page: '/crm', doneWith: ['crm.manage'], alsoWith: [SALES_REPORT_PERMISSION], label: 'پیگیری امروز و معوق همه همکاران' },
  { key: 'late_projects', page: '/projects', doneWith: ['projects.create'], label: 'پروژه تمام‌نشده که موعد پایانش گذشته است' },
  { key: 'draft_vouchers', page: '/accounting/vouchers', doneWith: ['accounting.vouchers_approve'], label: 'سند حسابداری پیش‌نویس در انتظار تأیید' },
  { key: 'due_cheques', page: '/accounting/cheques', doneWith: ['accounting.cheques'], label: 'چک با سررسید گذشته یا تا ۷ روز آینده' },
  { key: 'open_requisitions', page: '/procurement', doneWith: ['procurement.approve'], label: 'درخواست خرید در انتظار تأیید' },
  { key: 'reorder_items', page: '/reorder-alerts', doneWith: ['warehouse.in', 'procurement.create'], label: 'کالای رسیده به نقطه سفارش' },
  { key: 'workshop_tasks', page: '/workshop', doneWith: [WORKSHOP_SELF_PERMISSION], label: 'کار کارگاه که باید گزارش پایانش را ثبت کنید' },
] as const satisfies ReadonlyArray<{ key: string; page: string; doneWith: readonly string[]; alsoWith?: readonly string[]; label: string }>;

export type MyWorkKey = typeof MY_WORK_ROWS[number]['key'];

/** Days ahead a cheque's due date counts as this week's work */
export const DUE_CHEQUE_DAYS_AHEAD = 7;

export interface MyWorkRow {
  key: MyWorkKey;
  /** null: this number could not be read now; the other rows are still true */
  count: number | null;
  /** The address of the list that holds these very rows */
  path: string;
  /** v12, approvals: how many of them are the user's own drafts, waiting to be sent and not to be approved */
  toSend?: number;
}

export interface MyWorkAnswer { rows: MyWorkRow[] }

/** The key groups of a row; the user needs one key of each */
export function myWorkGates(row: typeof MY_WORK_ROWS[number]): Array<readonly string[]> {
  const gate = pageAccessRule(row.page)?.gate;
  return [row.doneWith, ...('alsoWith' in row ? [row.alsoWith] : []), ...(typeof gate === 'object' ? [gate.anyOf] : [])];
}

/** Whether the card has any row for this user; the server decides the same per row */
export function mayHaveWork(viewer: ViewerAccess | null | undefined): boolean {
  return MY_WORK_ROWS.some(row => myWorkGates(row).every(keys => passesGate({ anyOf: keys }, viewer)));
}

/** What the number of a row is about */
export function myWorkLabel({ key, count, toSend }: Pick<MyWorkRow, 'count' | 'toSend'> & { key: string }): string | undefined {
  if (key === 'approvals' && count && toSend) {
    return toSend >= count
      ? 'پیش‌نویس خودتان که باید ارسال شود'
      : `مورد در کارتابل شما: ${toPersianDigits(count - toSend)} تأیید و ${toPersianDigits(toSend)} ارسال پیش‌نویس خودتان`;
  }
  return MY_WORK_ROWS.find(row => row.key === key)?.label;
}
