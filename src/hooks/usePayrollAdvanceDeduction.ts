import { useState } from 'react';
import { fin } from '../lib/financialDecimal';
import { advanceWithinNet } from '../lib/payroll/advanceOffer';
import { statutoryAmountsOf, statutoryEntryError, type PayrollStatutoryEntry } from '../lib/payroll/statutoryForm';
import type { StatutoryAmounts } from '../lib/payroll/statutoryDeductions';
import { useOpeningRead } from './queries/readOnEveryOpening';
import { useAdvanceBalanceQuery, useStatutoryPreviewQuery } from './queries/usePayrollWindowQueries';

export interface PayrollAdvanceForm {
  isOpen: boolean;
  personnelId: number | '';
  /** the period in ISO, empty while it is not chosen */
  startDate: string;
  endDate: string;
  gross: number;
  /** the «پورسانت فروش» inside the gross */
  commission: number;
  deductions: number;
  runningDeduction: number;
  statutory: PayrollStatutoryEntry;
}

/**
 * v12, request 13: «کسر مساعده» of the payslip issue form starts with what the colleague owes from advances, at most the
 * payslip's net before it, and follows the form until the user writes an amount (0 included); another colleague starts anew.
 * The balance and the insurance and tax are the ones the form's own fields read (the same cache entries).
 */
export function usePayrollAdvanceDeduction(form: PayrollAdvanceForm) {
  const personnelId = form.isOpen && form.personnelId ? Number(form.personnelId) : null;
  const [typed, setTyped] = useState<{ personnelId: number | null; amount: number } | null>(null);
  const complete = personnelId !== null && !!form.startDate && !!form.endDate;
  const balanceRead = useOpeningRead(useAdvanceBalanceQuery(personnelId), form.isOpen);
  const statutoryRead = useOpeningRead(useStatutoryPreviewQuery<{ suggestion?: StatutoryAmounts } | null>(
    complete ? { personnelId, startDate: form.startDate, endDate: form.endDate, gross: form.gross, commission: form.commission } : null,
  ), form.isOpen);

  const outstanding = personnelId === null ? 0 : balanceRead.current?.outstandingAdvance ?? 0;
  const suggestion = complete ? statutoryRead.current?.suggestion : undefined;
  const suggested = suggestedAdvanceDeduction(outstanding, form, complete, suggestion);
  const own = typed && typed.personnelId === personnelId ? typed.amount : null;
  return {
    value: own ?? suggested,
    suggested,
    /** the amount is not the user's own and what it is worked out from is still on its way */
    waiting: own === null && personnelId !== null
      && ((balanceRead.current === undefined && !balanceRead.error)
        || (complete && outstanding > 0 && statutoryRead.current === undefined && !statutoryRead.error)),
    /** the balance was not read, so nothing is offered */
    failed: personnelId !== null && balanceRead.error !== null,
    setValue: (amount: number) => setTyped({ personnelId, amount }),
    /** back to the offered amount */
    followSuggestion: () => setTyped(null),
  };
}

/** min(what the colleague owes, the payslip's net before the advance), never below zero; 0 until the period is chosen */
export function suggestedAdvanceDeduction(
  outstanding: number,
  form: Pick<PayrollAdvanceForm, 'gross' | 'deductions' | 'runningDeduction' | 'statutory'>,
  complete: boolean,
  suggestion: StatutoryAmounts | undefined,
): number {
  if (!complete || !(outstanding > 0)) return 0;
  // without the suggestion only what the user typed is known; the server refuses a payslip whose net falls below zero
  const none: StatutoryAmounts = { employeeInsurance: '0', employerInsurance: '0', incomeTax: '0' };
  const legal = statutoryEntryError(form.statutory) ? none : statutoryAmountsOf(form.statutory, suggestion ?? none);
  const net = fin(form.gross || 0).subtract(legal.employeeInsurance).subtract(legal.incomeTax)
    .subtract(form.deductions || 0).subtract(form.runningDeduction || 0);
  return advanceWithinNet(outstanding, net).toNumber();
}
