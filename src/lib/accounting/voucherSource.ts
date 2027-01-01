/**
 * v9.0.294 (TD-552، B03-10، تصمیم ت۸ الف): منشأ سند حسابداری خودکار، مشترک میان سرور و صفحه اسناد حسابداری.
 *
 * سندی که یک منشأ صادر کرده (سند انبار یا فاکتور، تراکنش خزانه، چک، فیش حقوق، تخصیص مواد پروژه) و سند برگشت آن، از
 * صفحه اسناد حسابداری فقط تأیید و قطعی می‌شوند. حذف، ویرایش، بازگشت به پیش‌نویس، برگشت و اصلاح آن ۴۰۹
 * `VOUCHER_HAS_SOURCE` است؛ اثر آن فقط با ابطال منشأ (و ثبت دوباره آن) تغییر می‌کند. پیش‌تر این کارها پذیرفته می‌شد و
 * دفتر از موجودی و سند منشأ جدا می‌افتاد (ناوردایی‌های I3 و I4).
 */
export const VOUCHER_SOURCE_KINDS = ['document', 'treasury', 'cheque', 'payroll', 'bom_allocation', 'treasury_opening', 'colleague_expense', 'credit_purchase', 'purchase_correction', 'purchase_cost', 'purchase_cost_cancel', 'opening_correction', 'sales_correction', 'fixed_asset', 'fixed_asset_depreciation', 'stock_value'] as const;
export type VoucherSourceKind = typeof VOUCHER_SOURCE_KINDS[number];

export const VOUCHER_SOURCE_LABELS: Record<VoucherSourceKind, string> = {
  document: 'سند انبار یا فاکتور',
  treasury: 'تراکنش خزانه',
  cheque: 'چک',
  payroll: 'فیش حقوق',
  bom_allocation: 'تخصیص مواد پروژه',
  // v11 phase 3.1 (M2): the opening voucher of a treasury account and the adjustments of its opening balance
  treasury_opening: 'مانده اول دوره حساب خزانه',
  // v11 (the 1405 replay, tool 4): an expense a colleague paid from their own pocket
  colleague_expense: 'هزینهٔ پرداختی همکار',
  // v12 request 20: a purchase on credit that no warehouse receipt records
  credit_purchase: 'خرید نسیه',
  // v12: a purchase price corrected after the receipt, or the cost of goods a count found; it is changed by the next correction and never voided
  purchase_correction: 'اصلاح بها',
  // v12: freight and the like, recorded on the page of the purchase and taken back there
  purchase_cost: 'هزینهٔ خرید',
  purchase_cost_cancel: 'لغو هزینهٔ خرید',
  // v12: another price of the opening stock of an item, recorded in its Kardex window and changed by the next correction
  opening_correction: 'اصلاح بهای موجودی اولیه',
  // v12 request 9: another price of a final sales invoice, recorded on its page and changed by the next correction
  sales_correction: 'اصلاح قیمت فروش',
  // v12 evaluation: an asset older than the books, or one sold or retired; and the depreciation of a month
  fixed_asset: 'دارایی ثابت',
  fixed_asset_depreciation: 'استهلاک ماهانه',
  // v12: what a void or a return leaves to settle between the stock and the ledger (`VOID-RESIDUE-…`, `PRICE-SHARE-…`)
  stock_value: 'تنظیم بهای انبار هنگام برگشت کالا',
};

/** پیشوند شماره مرجع سندهای برگشت (ابطال، ابطال برای بازثبت، برگشتِ برگشت خزانه) */
export const REVERSAL_REFERENCE_PREFIXES = ['REV-V', 'VOID-REPOST-V', 'RE-REV-V'] as const;

/** Sources that are changed on their own page, not voided there and recorded again */
export const HINTED_SOURCE_KINDS: readonly VoucherSourceKind[] = ['treasury_opening', 'purchase_correction', 'purchase_cost', 'purchase_cost_cancel', 'opening_correction', 'sales_correction', 'fixed_asset', 'fixed_asset_depreciation'];

export function isReversalReference(referenceNumber?: string | null): boolean {
  const ref = referenceNumber ?? '';
  return REVERSAL_REFERENCE_PREFIXES.some(prefix => ref.startsWith(prefix));
}

export function voucherSourceLabel(kind?: string | null): string | null {
  return kind && (VOUCHER_SOURCE_KINDS as readonly string[]).includes(kind) ? VOUCHER_SOURCE_LABELS[kind as VoucherSourceKind] : null;
}

/**
 * v11 phase 3.1 (M2): what changes the effect of a voucher of this source, else null. An opening balance is changed in the
 * treasury account's own form (an adjustment voucher) and a corrected purchase price by the next correction, never voided;
 * every other source is voided and recorded again. The voucher that settles the stock value is changed by nothing.
 */
export function voucherSourceHint(kind?: string | null): string | null {
  const label = voucherSourceLabel(kind);
  if (!label) return null;
  if (kind === 'treasury_opening') return 'مانده اول دوره را در ویرایش همان حساب خزانه عوض کنید';
  if (kind === 'purchase_correction') return 'در صفحهٔ همان سند خرید (یا شمارش انبار) یک اصلاح بهای دیگر ثبت کنید';
  if (kind === 'purchase_cost') return 'در صفحهٔ همان سند خرید، «هزینه‌های خرید»، آن هزینه را لغو کنید';
  if (kind === 'purchase_cost_cancel') return 'در صفحهٔ همان سند خرید، «هزینه‌های خرید»، هزینه را دوباره ثبت کنید';
  if (kind === 'opening_correction') return 'در کاردکس همان کالا، «اصلاح بهای موجودی اولیه»، یک اصلاح دیگر ثبت کنید';
  if (kind === 'sales_correction') return 'در صفحهٔ همان فاکتور، «اصلاح قیمت فروش»، یک اصلاح دیگر ثبت کنید';
  if (kind === 'fixed_asset') return 'در «دارایی‌های ثابت»، ثبت یا فروش همان دارایی را برگردانید';
  if (kind === 'fixed_asset_depreciation') return 'در «دارایی‌های ثابت»، «استهلاک ماهانه»، سند همان ماه را لغو کنید و دوباره بسازید';
  return kind === 'stock_value' ? null : `${label} را ابطال کنید`;
}

/** The rest of «این سند را … صادر کرده است؛», for the voucher page and the refusal of the server */
export function voucherSourceAdvice(kind: string, hint = voucherSourceHint(kind)): string {
  return kind === 'stock_value' ? 'ارزش انبار و دفتر کل را برابر نگه می‌دارد، پس فقط تأیید می‌شود' : `برای تغییر آن، ${hint}`;
}
