import { fin } from '../financialDecimal.js';
import { DECIMAL_PATTERN, normalizeDecimalString } from '../numericInput.js';
import { purchaseRefKeys } from './purchaseRef.js';
import type { SettlementAllocationView } from './settlementAllocation.js';

/**
 * v12 request 20: a purchase on credit that no warehouse receipt records (freight, a service, a piece of equipment), shared
 * by the server and the treasury page. Its draft voucher debits the account and credits the supplier; payments with the same
 * reference number settle it, and what is left is what the supplier is still owed for it.
 */
export const CREDIT_PURCHASE_TEXT_MAX = 300;

export interface CreditPurchase {
  id: number;
  supplierId: number;
  supplierName: string;
  /** ISO day */
  date: string;
  /** the supplier's invoice or reference number as written */
  reference: string;
  accountId: number;
  accountCode: string;
  accountName: string;
  projectId: number | null;
  projectTitle: string;
  amount: number;
  settled: number;
  remaining: number;
  description: string;
  status: 'active' | 'voided';
  voucherId: number | null;
  voucherNumber: number | null;
  /** the payments, cheques and colleague expenses put on it */
  parts: SettlementAllocationView[];
}

export interface CreditPurchaseList {
  rows: CreditPurchase[];
  /** what is left of every live credit purchase together, also of those beyond the list */
  totalRemaining: number;
}

/** How a credit purchase is named where a document shows its number */
export function creditPurchaseTitle(purchase: { id: number; reference: string }): string {
  return purchase.reference.trim() || `بی شماره (${purchase.id})`;
}

/** Why a credit purchase is refused, or an empty text; the form and the server say the same */
export function creditPurchaseProblem(input: { supplierId: number | null; accountId: number | null; amount: string | number; reference?: string }): string {
  if (!input.supplierId) return 'تأمین‌کننده را از فهرست انتخاب کنید.';
  if (!input.accountId) return 'حساب هزینه یا دارایی خرید را انتخاب کنید.';
  const text = normalizeDecimalString(String(input.amount));
  if (!DECIMAL_PATTERN.test(text) || !fin(text).isPositive()) return 'مبلغ خرید باید عددی بزرگ‌تر از صفر باشد.';
  if (!fin(text).round(4).equals(fin(text))) return 'مبلغ خرید حداکثر چهار رقم اعشار دارد.';
  if (purchaseRefKeys(input.reference).length > 1) return 'هر خرید نسیه یک شمارهٔ مرجع دارد؛ برای چند فاکتور چند خرید ثبت کنید.';
  return '';
}
