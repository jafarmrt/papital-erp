import { toPersianDigits } from '../../utils/persianNumber';

/**
 * v12: approving every draft of a voucher list together («تأیید همه پیش‌نویس‌های این فهرست»). The server reads the list's
 * filters and answers what would be approved, its amount, and what would stay with the reason (`previewVoucherApproval`);
 * the screen then sends exactly those vouchers, in the version the user saw, a part at a time.
 */

/** why a draft of the list is left out; in the order the approval asks */
export const APPROVAL_REFUSAL_LABELS = {
  in_workflow: 'در گردش کار تأیید است؛ از کارتابل یا «گردش کار» همان سند تأیید می‌شود',
  own_voucher: 'خودتان ثبت یا ویرایش کرده‌اید؛ تأیید آن با کاربر دیگری است',
  awaiting_invoice: 'فاکتور فروش آن منتظر تأیید است؛ اول خود فاکتور را تأیید کنید',
  closed_year: 'سال مالی آن بسته است',
  locked_day: 'تاریخ آن در روزهای قفل‌شده است؛ جدا و با نوشتن دلیل تأیید می‌شود',
} as const;

export type ApprovalRefusalKind = keyof typeof APPROVAL_REFUSAL_LABELS;

export interface VoucherApprovalPreview {
  /** the drafts that may be approved, oldest first */
  vouchers: Array<{ id: number; version: number }>;
  /** their amount: rials, or `currency` when the list is of one currency */
  amount: string;
  currency: string;
  refused: Array<{ kind: ApprovalRefusalKind; voucherNumbers: number[] }>;
  /** drafts of the list past the `VOUCHER_APPROVAL_MAX` oldest, not looked at in this round */
  left: number;
}

/** the most drafts one round reads */
export const VOUCHER_APPROVAL_MAX = 5000;
/** the vouchers of one request; a longer list goes a part at a time, so no request runs for minutes */
export const VOUCHER_APPROVAL_PART = 200;

const LISTED_NUMBERS = 12;

/** «۱۲، ۱۳ و ۴ سند دیگر» */
export function voucherNumbersText(numbers: number[]): string {
  const listed = numbers.slice(0, LISTED_NUMBERS).map(n => toPersianDigits(String(n))).join('، ');
  return numbers.length > LISTED_NUMBERS ? `${listed} و ${toPersianDigits(String(numbers.length - LISTED_NUMBERS))} سند دیگر` : listed;
}
