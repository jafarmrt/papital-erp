import { useState } from 'react';
import toast from 'react-hot-toast';
import { fetchJson } from '../api';
import { confirmAction } from '../components/ConfirmDialogHost';
import { useViewerIdentity } from '../contexts/AuthContext';
import { fin } from '../lib/financialDecimal';
import { idempotentReplayMessage, isIdempotentReplay } from '../lib/idempotentReplay';
import { payrollDutyRefusal } from '../lib/payroll/payrollDuties';
import type { PayrollSelectedApproved } from '../lib/payroll/payrollMonthIssue';
import type { PieceworkPayroll } from '../types';
import { errorMessageOf, formatPersianNumber } from '../utils';
import { usePieceworkPermissions } from './usePieceworkPermissions';
import { useRialDisplay } from './useAppCurrency';

/**
 * v12, request 22: the ticks beside the draft payslips and «تأیید انتخاب‌شده‌ها». A tick belongs to the payslip as it was
 * seen (its version), so it falls off once somebody changes the payslip; one this user may not approve takes no tick.
 */
export function usePayrollSelection(payrolls: PieceworkPayroll[], onApproved: () => void) {
  const rial = useRialDisplay();
  const viewer = useViewerIdentity();
  const { canApprovePayroll } = usePieceworkPermissions();
  const [ticks, setTicks] = useState<ReadonlyMap<number, number | undefined>>(new Map());
  const [approving, setApproving] = useState(false);

  const canSelect = (payroll: PieceworkPayroll) => canApprovePayroll && payroll.status === 'draft' && !payrollDutyRefusal(payroll, viewer, 'approve');
  const isSelected = (payroll: PieceworkPayroll) => canSelect(payroll) && ticks.has(payroll.id) && ticks.get(payroll.id) === payroll.version;
  const selectable = payrolls.filter(canSelect);
  const selected = payrolls.filter(isSelected);
  const totalNet = selected.reduce((sum, payroll) => sum.add(payroll.netPayable || 0), fin(0)).toNumber();

  const approve = async () => {
    if (approving || selected.length === 0) return;
    // the question and the request are about the payslips of this moment, whatever the list reads meanwhile
    const payslips = selected.map(payroll => ({ id: payroll.id, version: payroll.version, expectedNetPayable: payroll.netPayable }));
    const count = formatPersianNumber(payslips.length);
    if (!(await confirmAction({
      title: 'تأیید فیش‌های انتخاب‌شده', message: `${count} فیش با جمع خالص ${rial.amount(totalNet)} تأیید شود؟ پس از تأیید آمادهٔ پرداخت می‌شوند.`, confirmText: `تأیید ${count} فیش`,
    }))) return;
    setApproving(true);
    try {
      const res = await fetchJson<PayrollSelectedApproved>('/piecework/payrolls/approve-selected', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payslips }), acceptReplay: true,
      });
      if (isIdempotentReplay(res)) toast(idempotentReplayMessage(res), { icon: 'ℹ️' });
      else toast.success(`${formatPersianNumber(res.payslips.length)} فیش تأیید شد و آمادهٔ پرداخت است.`);
      setTicks(new Map());
    } catch (err) {
      toast.error(errorMessageOf(err) || 'فیش‌های انتخاب‌شده تأیید نشد.');
    } finally {
      setApproving(false);
      // after a refusal too: a payslip may have changed since the list was read
      onApproved();
    }
  };

  return {
    /** the column of ticks is on screen only for a user who approves */
    enabled: canApprovePayroll,
    canSelect,
    isSelected,
    toggle: (payroll: PieceworkPayroll, on: boolean) => setTicks(all => {
      const next = new Map(all);
      if (on) next.set(payroll.id, payroll.version); else next.delete(payroll.id);
      return next;
    }),
    toggleAll: (on: boolean) => setTicks(new Map(on ? selectable.map(payroll => [payroll.id, payroll.version]) : [])),
    selectable,
    selected,
    totalNet,
    approving,
    approve,
  };
}

export type PayrollSelection = ReturnType<typeof usePayrollSelection>;
