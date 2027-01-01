import { canOpenPage, passesGate, type ViewerAccess } from '../permissions/pageAccess';
import { WORKFLOW_EXECUTE_PERMISSIONS } from '../permissions/workflowPermissions';
import { WORKSHOP_REVIEW_PERMISSION, WORKSHOP_SELF_PERMISSION } from '../permissions/workshopPermissions';

/**
 * v12: what the work of a person is, one table for the phone bar and for the shortcuts a dashboard starts with. A role is known
 * only by its keys, never by its code: a row is a person's own work when they hold a key that does it (`doneWith`) and may
 * open its page (`PAGE_ACCESS`). Their own works come first, in the order of this table; the pages they may only read fill
 * what is left. A new page that someone works in every day gets a row here.
 */
export interface RoleWorkRow {
  /** the id of its shortcut on the dashboard */
  id: string;
  page: string;
  /** what opens for a person who may not open `page` */
  fallbackPage?: string;
  /** keys that do this work; none: a page to read */
  doneWith: readonly string[];
  /** for a page that opens by a key of another section too: who reads it for its own sake; without one of these it fills no empty place */
  readWith?: readonly string[];
  /** the word under its button on a phone; a row without one never comes to the phone bar */
  phoneLabel?: string;
}

export const ROLE_WORK: readonly RoleWorkRow[] = [
  { id: 'workshop', page: '/workshop', fallbackPage: '/workshop/review', doneWith: [WORKSHOP_SELF_PERMISSION, WORKSHOP_REVIEW_PERMISSION], phoneLabel: 'کارگاه' },
  { id: 'approval_inbox', page: '/approval-inbox', doneWith: WORKFLOW_EXECUTE_PERMISSIONS, phoneLabel: 'تأییدها' },
  { id: 'crm', page: '/crm', doneWith: ['crm.manage'], phoneLabel: 'فروش' },
  { id: 'projects', page: '/projects', doneWith: ['projects.create', 'projects.edit'], phoneLabel: 'پروژه‌ها' },
  { id: 'procurement', page: '/procurement', doneWith: ['procurement.order', 'procurement.approve'], readWith: ['procurement.view'], phoneLabel: 'خرید' },
  { id: 'create_invoice', page: '/invoices/create', fallbackPage: '/invoices', doneWith: ['documents.create'], phoneLabel: 'فاکتور' },
  { id: 'vouchers', page: '/accounting/vouchers', doneWith: ['accounting.vouchers'], phoneLabel: 'سندها' },
  { id: 'treasury', page: '/accounting/treasury', doneWith: ['accounting.treasury'], phoneLabel: 'خزانه' },
  { id: 'piecework', page: '/piecework', doneWith: ['piecework.log'], phoneLabel: 'کارکرد' },
  { id: 'receipts', page: '/receipts', doneWith: ['warehouse.in', 'warehouse.out'], phoneLabel: 'ورود و خروج' },
  { id: 'audit', page: '/audit', doneWith: ['audit.apply'], phoneLabel: 'شمارش انبار' },
  { id: 'cheques', page: '/accounting/cheques', doneWith: ['accounting.cheques'], phoneLabel: 'چک‌ها' },
  { id: 'site_orders', page: '/site-orders', doneWith: ['site_orders.manage'], phoneLabel: 'سفارش سایت' },
  { id: 'site_messages', page: '/site-messages', doneWith: ['site_messages.manage'], phoneLabel: 'پیام سایت' },
  { id: 'site_reviews', page: '/site-reviews', doneWith: ['site_reviews.manage'], phoneLabel: 'نظرها' },
  { id: 'site_buyers', page: '/site-buyers', doneWith: ['site_buyers.manage'], phoneLabel: 'خریداران' },
  { id: 'daily_logs', page: '/daily-logs', doneWith: ['daily_logs.create'], phoneLabel: 'گزارش کار' },
  { id: 'customers', page: '/customers', doneWith: ['customers.manage'] },
  { id: 'products', page: '/products', doneWith: ['products.create', 'products.edit'] },
  { id: 'reorder_alerts', page: '/reorder-alerts', doneWith: ['warehouse.in', 'procurement.create'] },
  { id: 'pricing', page: '/pricing', doneWith: ['products.edit_price'] },
  { id: 'personnel', page: '/personnel', doneWith: ['personnel.manage'] },
  { id: 'accounting', page: '/accounting/dashboard', doneWith: [] },
  { id: 'inventory_status', page: '/inventory-status', doneWith: [] },
  { id: 'my_payslips', page: '/my-payslips', doneWith: [] },
];

/** A work as it opens for this person: `path` is the page they may open */
export interface ViewerWork extends RoleWorkRow { path: string; own: boolean }

const openPathOf = (row: RoleWorkRow, viewer: ViewerAccess | null | undefined): string | null => {
  if (canOpenPage(row.page, viewer)) return row.page;
  return row.fallbackPage && canOpenPage(row.fallbackPage, viewer) ? row.fallbackPage : null;
};

/** Whether this work is the person's own and not only a page they may read */
export function doesWork(id: string, viewer: ViewerAccess | null | undefined): boolean {
  return worksOf(viewer).some(work => work.id === id && work.own);
}

/** The rows this person may open, their own works first */
export function worksOf(viewer: ViewerAccess | null | undefined): ViewerWork[] {
  const open = ROLE_WORK.flatMap((row): ViewerWork[] => {
    const path = openPathOf(row, viewer);
    const own = passesGate({ anyOf: row.doneWith }, viewer);
    const reads = !row.readWith || passesGate({ anyOf: row.readWith }, viewer);
    return path && (own || reads) ? [{ ...row, path, own }] : [];
  });
  return [...open.filter(work => work.own), ...open.filter(work => !work.own)];
}
