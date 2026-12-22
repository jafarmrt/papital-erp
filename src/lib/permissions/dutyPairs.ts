import { isSystemAdminRole } from './permissionCatalog';

/**
 * Two ends of one job that a second person is meant to look at (full review, package 2). A role holding both ends gives one
 * user the whole job, so the role form and the roles tab say so. It is a note only: the role is saved, no template changes and
 * no server check reads this list. The system admin holds every permission by design and is left out. Recording and approving
 * a manual voucher is no pair here: the approve key brings the record key with it (`requires`), so every approver would be
 * marked, and `assertNotApprovedByMaker` already asks a second user for each voucher.
 */
export interface DutyPair {
  id: string;
  /** Any key of the first list with any key of the second makes the pair */
  first: readonly string[];
  second: readonly string[];
  /** What a holder of both can do alone, or how the app still asks for a second user */
  text: string;
}

export const DUTY_PAIRS: readonly DutyPair[] = [
  {
    id: 'treasury', first: ['accounting.treasury'], second: ['accounting.vouchers_approve'],
    text: 'دریافت و پرداخت پول و تأیید سند حسابداری: کسی که دریافت یا پرداخت را ثبت می‌کند سند همان پول را هم تأیید می‌کند.',
  },
  {
    id: 'payslip_issue', first: ['piecework.payroll'], second: ['piecework.payroll_approve'],
    text: 'صدور و تأیید فیش حقوق: برنامه باز هم نمی‌گذارد کسی فیشی را که خودش صادر کرده تأیید کند.',
  },
  {
    id: 'payslip_pay', first: ['piecework.payroll_approve'], second: ['piecework.pay'],
    text: 'تأیید و پرداخت فیش حقوق: یک نفر فیش را هم تأیید می‌کند و هم پولش را می‌پردازد.',
  },
  {
    id: 'purchase', first: ['procurement.create', 'procurement.manage', 'procurement.order'], second: ['procurement.approve'],
    text: 'ثبت یا سفارش خرید و تأیید آن: در گردش کار آمادهٔ برنامه، کسی درخواستی را که خودش ثبت کرده یا آخرین بار ویرایش کرده تأیید نمی‌کند، و قیمت خیلی بالاتر از برآورد را کاربر دیگری تأیید می‌کند.',
  },
];

/** The pairs whose two ends this list of permissions holds */
export function heldDutyPairs(permissions: readonly string[]): DutyPair[] {
  const held = new Set(permissions);
  return DUTY_PAIRS.filter(pair => pair.first.some(key => held.has(key)) && pair.second.some(key => held.has(key)));
}

/** The same for a stored role; the system admin has none, as it holds every permission by design */
export function dutyPairsOfRole(role: { code?: string | null; permissions?: readonly string[] | null }): DutyPair[] {
  return isSystemAdminRole(role.code) ? [] : heldDutyPairs(Array.isArray(role.permissions) ? role.permissions : []);
}
