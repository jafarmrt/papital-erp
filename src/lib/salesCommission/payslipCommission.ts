import { DECIMAL_PATTERN, normalizeDecimalString } from '../numericInput.js';
import { fin } from '../financialDecimal.js';

/**
 * v12 evaluation: «پورسانت فروش» of a payslip as the windows show it (`GET /piecework/commission-preview`, docs/rules/payroll.md
 * «Sales Commission»), and what they send back. Amounts are decimal text in rials.
 */
export const COMMISSION_REASON_MAX = 500;

export interface PayslipCommissionPreview {
  /** the amount the payslip takes; null = this personnel has no percent or target, and the payslip has no such row */
  calculated: string | null;
  /** earned inside the period */
  ofPeriod: string;
  /** earned before it and not given yet; a minus = taken back (a return after its commission was given) */
  earlier: string;
  /** the minus that stays for the next payslip, because a payslip takes no negative commission */
  carried: string;
}

/** What the user wrote; an empty amount is the calculated one */
export interface PayslipCommissionEntry { amount: string; reason: string }
export const EMPTY_COMMISSION_ENTRY: PayslipCommissionEntry = { amount: '', reason: '' };

const typedAmount = (entry: PayslipCommissionEntry): string => normalizeDecimalString(entry.amount ?? '');
const isAmount = (text: string): boolean => DECIMAL_PATTERN.test(text) && !text.startsWith('-');

/** The commission the payslip gets with what is written so far */
export function commissionAmountOf(entry: PayslipCommissionEntry, preview: PayslipCommissionPreview | null): number {
  if (!preview || preview.calculated === null) return 0;
  const typed = typedAmount(entry);
  return Number(typed !== '' && isAmount(typed) ? typed : preview.calculated);
}

/** Another amount than the calculated one without a reason: the server refuses it (`PAYROLL_COMMISSION_REASON_REQUIRED`) */
export function commissionNeedsReason(entry: PayslipCommissionEntry, preview: PayslipCommissionPreview | null): boolean {
  return commissionChanged(entry, preview) && !entry.reason.trim();
}

export function commissionChanged(entry: PayslipCommissionEntry, preview: PayslipCommissionPreview | null): boolean {
  if (!preview || preview.calculated === null) return false;
  return fin(commissionAmountOf(entry, preview)).subtract(preview.calculated).abs().greaterThanOrEqual(1);
}

/** The body of the issue; of a draft edit with `stored`, where null asks for the calculated amount again */
export function commissionPayloadOf(entry: PayslipCommissionEntry, preview: PayslipCommissionPreview | null, edit = false): { salesCommission?: string | null; salesCommissionReason?: string } {
  if (!preview || preview.calculated === null) return {};
  if (!commissionChanged(entry, preview)) return edit ? { salesCommission: null } : {};
  return { salesCommission: typedAmount(entry), salesCommissionReason: entry.reason.trim().slice(0, COMMISSION_REASON_MAX) };
}
