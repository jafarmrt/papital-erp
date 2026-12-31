import { toPersianDigits } from '../../utils/persianNumber';
import { HINTED_SOURCE_KINDS, isReversalReference, voucherSourceAdvice, voucherSourceLabel, type VoucherSourceKind } from './voucherSource';

/**
 * v9.0.298 (TD-568، B03-26): منوی ردیف سند حسابداری فقط کاری را پیشنهاد می‌دهد که سرور می‌پذیرد. پیش‌تر سند تأییدشده
 * «ویرایش مستقیم» داشت (سرور فقط پیش‌نویس را ویرایش می‌کند)، سند دائم «سند اصلاحی» داشت (سرور اصلاح سند دائم را رد
 * می‌کند)، سند بستن سال معکوس و اصلاح داشت و سند برگشت دوباره برگشت می‌خورد؛ همه ۴۰۹ یا ۴۲۲ می‌گرفتند.
 *
 * قاعده‌ها همان سرورند (`voucher.service.ts`): ویرایش و حذف فقط پیش‌نویس؛ بازگشت به پیش‌نویس فقط تأییدشده؛ برگشت
 * تأییدشده و دائم؛ اصلاح فقط تأییدشده؛ سند برگشت نه برگشت می‌خورد نه اصلاح می‌شود (پیش‌نویسش فقط حذف می‌شود، v12)؛ سند منشأدار (TD-552) و سند بستن
 * سال (TD-559) هیچ‌یک از این کارها را ندارند. گردش کار همیشه هست.
 */
export type VoucherRowAction = 'edit' | 'delete' | 'revert_to_draft' | 'reverse' | 'correct' | 'workflow';

export interface VoucherRowFacts {
  status: string;
  sourceKind?: string | null;
  sourceFiscalYear?: number | null;
  referenceNumber?: string | null;
  /** v10.0.x (TD-1239): شماره سند برگشت فعال؛ سندی که برگشت خورده نه دوباره برگشت می‌خورد، نه اصلاح می‌شود، نه به پیش‌نویس برمی‌گردد */
  reversedByVoucherNumber?: string | null;
  /** v12: that reversal is a draft, so the voucher is in the books until it is approved */
  reversalPending?: boolean;
  /** v10.1.11 (TD-1263): the voucher's workflow is running, so its status moves only through the workflow steps */
  inWorkflow?: boolean;
}

/** v10.0.27 (TD-965): `canApprove` = دارنده `accounting.vouchers_approve`؛ بی آن بازگشت به پیش‌نویس پیشنهاد نمی‌شود */
export function voucherRowActions(v: VoucherRowFacts, access: { canApprove?: boolean } = {}): VoucherRowAction[] {
  const canApprove = access.canApprove ?? true;
  const locked = Boolean(voucherSourceLabel(v.sourceKind)) || (v.sourceFiscalYear !== null && v.sourceFiscalYear !== undefined);
  const reversal = isReversalReference(v.referenceNumber);
  // v10.0.x (TD-1239): سندی که برگشت فعال دارد و خود سند برگشت فقط با سند تازه تغییر می‌کنند (همان قاعده سرور)
  const reversed = Boolean(v.reversedByVoucherNumber);
  const actions: VoucherRowAction[] = [];
  if (!locked) {
    if (v.status === 'draft' && !reversal) actions.push('edit');
    // v12: the draft that replaces a reversed voucher is deleted only by an approver (`VOUCHER_CORRECTION_DELETE_NEEDS_APPROVER`)
    if (v.status === 'draft' && (canApprove || !v.referenceNumber?.startsWith('CORR-V'))) actions.push('delete');
    if (!reversal && !reversed && !v.inWorkflow && v.status === 'approved' && canApprove) actions.push('revert_to_draft');
    if (!reversal && !reversed && (v.status === 'approved' || v.status === 'permanent')) actions.push('reverse');
    if (!reversal && !reversed && v.status === 'approved') actions.push('correct');
  }
  actions.push('workflow');
  return actions;
}

/** v12 request 23: why the voucher of a sales invoice is not approved yet */
export const awaitingInvoiceNote = (invoiceNumber: string): string =>
  `فاکتور فروش ${toPersianDigits(invoiceNumber)} «منتظر تأیید» است؛ اول خود فاکتور را در «فاکتورها» تأیید کنید.`;

/** چرا منوی سند قفل‌شده کار تغییر ندارد؛ برای سند آزاد null */
export function voucherLockNote(v: VoucherRowFacts): string | null {
  const label = voucherSourceLabel(v.sourceKind);
  if (label) return `این سند را ${label} صادر کرده است؛ ${voucherSourceAdvice(v.sourceKind ?? '')}.`;
  if (v.sourceFiscalYear !== null && v.sourceFiscalYear !== undefined) {
    const year = toPersianDigits(String(v.sourceFiscalYear));
    return `این سند را بستن سال مالی ${year} صادر کرده است و فقط با بازگشایی سال ${year} تغییر می‌کند.`;
  }
  if (v.reversedByVoucherNumber && v.reversalPending) {
    return `سند برگشتی این سند با شماره ${toPersianDigits(String(v.reversedByVoucherNumber))} پیش‌نویس است و پس از تأیید اثر می‌کند؛ برای انصراف، همان پیش‌نویس را حذف کنید.`;
  }
  // v10.0.x (TD-1239)
  if (v.reversedByVoucherNumber) {
    return `این سند با سند شماره ${toPersianDigits(String(v.reversedByVoucherNumber))} برگشت خورده است؛ برای ثبت دوباره، سند تازه بزنید.`;
  }
  if (isReversalReference(v.referenceNumber)) {
    return v.status === 'draft'
      ? 'این سند برگشت سند دیگری است و ویرایش نمی‌شود؛ اگر نادرست است حذفش کنید و برگشت را دوباره بزنید.'
      : 'این سند برگشت است و تغییر نمی‌کند؛ برای ثبت دوباره، سند تازه بزنید.';
  }
  return null;
}

export type VoucherConfirmKind = 'finalize' | 'approve' | 'revert_to_draft' | 'delete';

/** متن پنجره تأیید کارهای ردیف سند؛ هیچ متنی راهی را که سرور ندارد وعده نمی‌دهد */
export function voucherConfirmTexts(kind: VoucherConfirmKind, v: VoucherRowFacts & { voucherNumber: number | string }) {
  const number = toPersianDigits(String(v.voucherNumber));
  const label = voucherSourceLabel(v.sourceKind);
  switch (kind) {
    case 'finalize':
      return {
        title: 'قطعی‌سازی سند حسابداری',
        message: label && v.sourceKind === 'treasury_opening'
          ? `سند شماره ${number} دائم شود؟ سند دائم ویرایش، حذف و اصلاح نمی‌شود و حساب خزانهٔ آن دیگر حذف نمی‌شود؛ مانده اول دوره فقط با سند اصلاحی همان حساب عوض می‌شود.`
          : label && v.sourceKind && (v.sourceKind === 'stock_value' || HINTED_SOURCE_KINDS.includes(v.sourceKind as VoucherSourceKind))
          ? `سند شماره ${number} دائم شود؟ سند دائم ویرایش، حذف و اصلاح نمی‌شود؛ ${voucherSourceAdvice(v.sourceKind)}.`
          : label
          ? `سند شماره ${number} دائم شود؟ سند دائم ویرایش، حذف و اصلاح نمی‌شود و اثر آن فقط با ابطال ${label} برمی‌گردد.`
          : `سند شماره ${number} دائم شود؟ سند دائم ویرایش، حذف و اصلاح نمی‌شود و فقط با «صدور سند برگشتی (ابطال سند)» بی‌اثر می‌شود.`,
        confirmText: 'بله، قطعی شود',
      };
    case 'approve':
      return {
        title: 'تأیید حسابداری سند',
        message: `سند شماره ${number} تأیید شود؟ با تأیید، سند در دفاتر و گزارش‌های مالی می‌آید.`,
        confirmText: 'بله، تأیید شود',
      };
    case 'revert_to_draft':
      return {
        title: 'بازگشت سند به پیش‌نویس',
        message: `سند شماره ${number} به پیش‌نویس برگردد؟ سند تا تأیید دوباره از دفاتر و گزارش‌ها بیرون می‌رود و ویرایش‌پذیر می‌شود.`,
        confirmText: 'بله، به پیش‌نویس برگردد',
      };
    default:
      return {
        title: 'حذف سند حسابداری',
        message: `سند پیش‌نویس شماره ${number} حذف شود؟`,
        confirmText: 'بله، حذف شود',
      };
  }
}

/**
 * v10.0.121 (TD-1120): کار اصلی ستون اقدام ردیف سند. نشان «قفل دفاتر» فقط برای سند دائم است؛ پیش‌تر هر سندی که دکمه
 * تأیید یا قطعی‌سازی نداشت (پیش‌نویس یا تأییدشده برای کاربری بی آن مجوز) هم «قفل دفاتر» و «سند دائم» نشان می‌داد.
 */
export type VoucherPrimaryAction = 'approve' | 'finalize' | 'locked' | 'in_workflow' | null;

/** v10.1.11 (TD-1263): a draft or approved voucher whose workflow runs is approved and finalized only in its workflow */
export function voucherPrimaryAction(status: string, access: { canApprove: boolean; canFinalize: boolean }, inWorkflow = false): VoucherPrimaryAction {
  if (status === 'permanent') return 'locked';
  if (inWorkflow && (status === 'draft' || status === 'approved')) return 'in_workflow';
  if (status === 'draft') return access.canApprove ? 'approve' : null;
  if (status === 'approved') return access.canFinalize ? 'finalize' : null;
  return null;
}
