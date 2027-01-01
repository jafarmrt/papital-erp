import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { fin, type DecimalValue } from '../financialDecimal.js';

/**
 * v12 evaluation: what a seller's commission is worked out from, by its start day (docs/rules/payroll.md «Sales Commission»).
 * The percent of a day is the one in force on that day; the target and the bonus of a month are the ones in force on its last
 * day. Before the first start day everything is 0, and a row of zeros ends a commission. The server and the windows read these
 * rules from here.
 */
export interface CommissionTerm {
  /** ISO day these numbers start */
  effectiveFrom: string;
  /** of the money received on the seller's invoices, without VAT and shipping */
  percent: DecimalValue;
  /** the sales of a month the seller is to reach, in rials; 0 = no target */
  monthlyTarget: DecimalValue;
  /** what reaching it adds, in rials */
  targetBonus: DecimalValue;
}

/** The numbers of a personnel as the API sends and takes them */
export interface CommissionTermView { effectiveFrom: string; percent: string; monthlyTarget: string; targetBonus: string }

/** the numbers of one personnel with the version the next save sends back */
export interface CommissionTermsView { personnelId: number; fullName: string; terms: CommissionTermView[]; version: string }

/** more rows than anyone needs: a target for each month of ten years */
export const COMMISSION_TERMS_MAX = 120;

export const sortedCommissionTerms = <T extends { effectiveFrom: string }>(terms: readonly T[]): T[] =>
  [...terms].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : 0));

/** The numbers in force on an ISO day, or null before the first of them (`terms` oldest first) */
export function commissionTermOn<T extends { effectiveFrom: string }>(terms: readonly T[], iso: string): T | null {
  let current: T | null = null;
  for (const term of terms) if (term.effectiveFrom <= iso) current = term;
  return current;
}

/** Why a list of numbers cannot be saved (server 422 with this code, form before sending), or null */
export function commissionTermsRefusal(terms: readonly CommissionTerm[]): { code: string; message: string } | null {
  if (terms.length > COMMISSION_TERMS_MAX) {
    return { code: 'COMMISSION_TERMS_TOO_MANY', message: `حداکثر ${toPersianDigits(COMMISSION_TERMS_MAX)} ردیف ثبت می‌شود.` };
  }
  if (terms.some(term => !term.effectiveFrom)) {
    return { code: 'COMMISSION_TERM_DAY_MISSING', message: 'تاریخ شروع هر ردیف را وارد کنید.' };
  }
  const days = terms.map(term => term.effectiveFrom);
  const repeated = days.find((day, index) => days.indexOf(day) !== index);
  if (repeated) {
    return { code: 'COMMISSION_TERM_DAY_REPEATED', message: `برای ${toPersianDigits(isoToJalaliDate(repeated))} دو ردیف وارد شده است؛ یکی را بردارید.` };
  }
  for (const term of terms) {
    const from = toPersianDigits(isoToJalaliDate(term.effectiveFrom));
    const [percent, target, bonus] = [fin(term.percent), fin(term.monthlyTarget), fin(term.targetBonus)];
    if (percent.isNegative() || percent.greaterThan(100)) {
      return { code: 'COMMISSION_PERCENT_INVALID', message: `درصد پورسانت از ${from} باید میان ۰ تا ۱۰۰ باشد.` };
    }
    if (target.isNegative() || bonus.isNegative()) {
      return { code: 'COMMISSION_AMOUNT_NEGATIVE', message: `هدف فروش و پاداش از ${from} نمی‌تواند منفی باشد.` };
    }
    if (bonus.isPositive() && !target.isPositive()) {
      return { code: 'COMMISSION_TARGET_MISSING', message: `برای پاداش رسیدن به هدف از ${from}، هدف فروش ماهانه را هم وارد کنید.` };
    }
  }
  return null;
}
