import { requisitionActionLabel } from './requisitionFields';

/**
 * OBS-R2-38 (TD-992): دکمه‌های اقدام پنجره جزئیات درخواست خرید از اقدام‌هایی ساخته می‌شوند که سرور برای گام جاری
 * گردش کار و همین کاربر مجاز می‌داند (`availableTransitions` پاسخ `GET /workflow/instance/purchase_requisition/:id`)،
 * نه از وضعیت درخواست. پیش‌تر هر درخواستِ «در انتظار» دکمه «تأیید» را نشان می‌داد، حتی به آغازکننده‌ای که سرور تأییدش
 * را رد می‌کند، و گام سفارشی گردش کار دکمه‌ای می‌گرفت که در آن گام اقدامی ندارد.
 */

/** اقدام دریافت را تحویل سفارش اجرا می‌کند، نه دکمه اقدام (همان کلیدهای RECEIVE_ACTION_KEYS سرور) */
export const REQUISITION_RECEIVE_ACTION_KEYS: ReadonlySet<string> = new Set(['receive_items', 'mark_received', 'receive']);

export interface RequisitionTransitionRef {
  actionKey: string;
  title?: string | null;
}

export interface RequisitionActionButton {
  actionKey: string;
  label: string;
  tone: 'approve' | 'reject';
}

const REJECT_ACTION_PATTERN = /reject|cancel/;

function buttonOf(actionKey: string, title?: string | null): RequisitionActionButton {
  return {
    actionKey,
    label: requisitionActionLabel(actionKey, title),
    tone: REJECT_ACTION_PATTERN.test(actionKey) ? 'reject' : 'approve',
  };
}

/** یک دکمه برای هر اقدام مجاز گام جاری، بی اقدام دریافت و بی تکرار کلید */
export function requisitionActionButtons(transitions: readonly RequisitionTransitionRef[] | undefined): RequisitionActionButton[] {
  const seen = new Set<string>();
  const buttons: RequisitionActionButton[] = [];
  for (const t of Array.isArray(transitions) ? transitions : []) {
    const key = String(t?.actionKey || '');
    if (!key || seen.has(key) || REQUISITION_RECEIVE_ACTION_KEYS.has(key)) continue;
    seen.add(key);
    buttons.push(buttonOf(key, t.title));
  }
  return buttons;
}

/**
 * درخواست قدیمی بی نمونه گردش کار: سرور با نخستین اقدام، گردش کار را از گام آغاز می‌سازد، پس فقط درخواستِ «در انتظار»
 * با مجوز تأیید، اقدام‌های گام آغاز گردش کار پیش‌فرض را می‌گیرد. v11 phase 6.3a (review 3 of #406, U10): the workflow
 * starts in the requester's name, so the requester whom the approval step leaves out (`initiatorCannotApprove`) is not
 * offered «تأیید», which the server refuses; «رد» stays.
 */
export function requisitionActionsWithoutInstance(status: string, canApprove: boolean, initiatorCannotApprove = false): RequisitionActionButton[] {
  if (status !== 'pending' || !canApprove) return [];
  return initiatorCannotApprove ? [buttonOf('reject_request')] : [buttonOf('approve_request'), buttonOf('reject_request')];
}

/** v11 phase 6.3a (U10): why the split and order buttons are off for the requisition's initiator or last editor */
export const INITIATOR_CANNOT_APPROVE = 'ثبت یا آخرین ویرایش این درخواست با شما بوده؛ پیش از صدور سفارش خرید، کس دیگری با حق تأیید باید آن را تأیید کند.';
/**
 * v11 phase 6.3b: the short line under the off button of each row of the list; the whole sentence stays in the button's
 * description and tooltip. A requester with many open requisitions read the long sentence on every row.
 */
export const INITIATOR_CANNOT_APPROVE_SHORT = 'تأیید با کس دیگری است';

/** وضعیت ناشناخته «other» است؛ وضعیت‌های قدیمی approved، completed و cancelled را سرور هنوز می‌خواند (TD-326) */
export type RequisitionStage = 'approval' | 'ordered' | 'received' | 'rejected' | 'consolidated' | 'other';

const STAGE_OF_STATUS: Readonly<Record<string, RequisitionStage>> = {
  pending: 'approval', under_review: 'approval', manager_approval: 'approval',
  ordered: 'ordered', approved: 'ordered',
  received: 'received', completed: 'received',
  rejected: 'rejected', cancelled: 'rejected',
  consolidated: 'consolidated',
};

export function requisitionStage(status: unknown): RequisitionStage {
  return STAGE_OF_STATUS[String(status ?? '')] ?? 'other';
}

/**
 * نام سند پیوسته به ردیف: شماره عطف سفارش خرید، وگرنه «سند» با شماره فارسی؛ هرگز «سند #شناسه». v11 phase 6.3a (review 4
 * of #406, U21): the reference goes through `formatCode`, so the window shows it as the order list beside it does.
 */
export function linkedDocumentLabel(
  docId: number,
  orders: readonly { id: number; refNumber?: string | null }[],
  formatNumber: (n: number) => string,
  formatCode: (code: string) => string = code => code,
): string {
  const ref = orders.find(o => Number(o.id) === Number(docId))?.refNumber?.trim();
  return ref ? `سفارش ${formatCode(ref)}` : `سند ${formatNumber(docId)}`;
}

// v10.1.9: after approval the window's order button is «مشاهده / ثبت سفارش تامین‌کننده» (the desk row's «تفکیک و صدور سفارش»;
// v11 6.3p, U9: one vocabulary درخواست → سفارش → رسید, before «… فاکتور …»);
// «تفکیک تأمین‌کننده و صدور سفارش خرید» shows only before approval, while bulk delivery shows only after it
export const BULK_DELIVERY_NO_ORDERS = 'هنوز سفارش خریدی برای این درخواست صادر نشده است؛ ابتدا با «مشاهده / ثبت سفارش تامین‌کننده» در همین پنجره، یا «تفکیک و صدور سفارش» در ردیف میز تدارکات، سفارش خرید صادر کنید.';
export const BULK_DELIVERY_ALL_DELIVERED = 'همه سفارش‌های خرید این درخواست پیش‌تر تحویل انبار شده‌اند.';

/** سفارش‌هایی که تحویل گروهی باید تحویل دهد؛ بی سفارش باز، پیام به جای پنجره خالی */
export function bulkDeliveryPlan<T extends { id: number; status?: string }>(orders: readonly T[]): { orders: T[] } | { error: string } {
  const open = orders.filter(o => o.status !== 'final');
  if (open.length > 0) return { orders: open };
  return { error: orders.length === 0 ? BULK_DELIVERY_NO_ORDERS : BULK_DELIVERY_ALL_DELIVERED };
}

/** پاسخ `GET /procurement/requisitions/:id/workflow-actions` */
export interface RequisitionWorkflowActions {
  /** درخواست نمونه گردش کار دارد؛ بی آن، requisitionActionsWithoutInstance */
  hasInstance: boolean;
  actions: RequisitionTransitionRef[];
}
