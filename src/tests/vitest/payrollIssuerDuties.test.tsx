import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithQuery } from './helpers/queryWrapper';

const viewer = { current: { id: 9, isAdmin: false } as { id: number; isAdmin: boolean } | null };
vi.mock('../../contexts/AuthContext', async () => ({
  ...(await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext')),
  useViewerIdentity: () => viewer.current,
}));
const PAYMENTS = [{ id: 11, transactionNumber: 'PAY-T-11', amount: 1000000, status: 'completed', bankAccountTitle: 'Test bank', date: '2026-05-01' }];
vi.mock('../../api', () => ({ fetchJson: async (url: string) => (url.endsWith('/payments') ? PAYMENTS : {}) }));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});
vi.mock('../../hooks/useCompanyName', () => ({ useCompanyName: () => '' }));
vi.mock('../../hooks/usePieceworkPermissions', () => ({
  usePieceworkPermissions: () => ({ canManageTasks: true, canLog: true, canIssuePayroll: true, canApprovePayroll: true, canPay: true }),
}));

import { PieceworkPayrollsTab } from '../../components/piecework/PieceworkPayrollsTab';
import { PieceworkPayslipModal } from '../../components/piecework/PieceworkPayslipModal';
import { payrollDutyRefusal, type PayrollDuty, type PayrollDutyFacts, type PayrollDutyViewer } from '../../lib/payroll/payrollDuties';
import type { PieceworkPayroll } from '../../types';
import { READ_OK } from './helpers/readStates';

afterEach(cleanup);

const noop = () => undefined;
const payslip = (id: number, status: PieceworkPayroll['status'], createdById: number | null, approvedById: number | null = status === 'draft' ? null : 4): PieceworkPayroll => ({
  id, payrollNumber: `PAY-${id}`, personnelId: 5, personnelName: 'کارگر', startDate: '2026-08-23', endDate: '2026-09-22', title: 'فیش',
  totalPieceworkAmount: 1000000, totalBonuses: 0, totalDeductions: 0, netPayable: 1000000, paidAmount: 0, status, createdById, approvedById,
});
const refusalOf = (facts: PayrollDutyFacts, who: PayrollDutyViewer | null, duty: PayrollDuty) => payrollDutyRefusal(facts, who, duty)?.message ?? null;
const button = (text: string) => screen.getByText(text).closest('button') as HTMLButtonElement;

// v10.0.193 (TD-1083 / TD-1084, payroll duties plan t2 / t3 «الف»): the issuer sees approve and pay disabled with the reason
describe('the issuer of a payslip does not approve it, and pays it only once another user approved it (TD-1084, v11)', () => {
  it('the shared rule spares other users, the system admin and a payslip without an issuer', () => {
    const own = { createdById: 9 };
    expect(refusalOf(own, { id: 9, isAdmin: false }, 'approve')).toContain('تأیید آن با کاربر دیگری است');
    expect(refusalOf({ ...own, status: 'draft' }, { id: 9, isAdmin: false }, 'pay')).toContain('پس از تأیید کاربر دیگری');
    // v11: once another user approved it, the issuer pays it and voids its payment
    expect(refusalOf({ ...own, status: 'approved', approvedById: 4 }, { id: 9, isAdmin: false }, 'pay')).toBeNull();
    expect(refusalOf({ ...own, status: 'partially_paid', approvedById: 4 }, { id: 9, isAdmin: false }, 'pay')).toBeNull();
    // not one with no approver kept (approved before v11), nor one they approved themselves (as system admin)
    expect(refusalOf({ ...own, status: 'approved', approvedById: null }, { id: 9, isAdmin: false }, 'pay')).toContain('تأییدکنندهٔ این فیش ثبت نشده');
    expect(refusalOf({ ...own, status: 'approved', approvedById: 9 }, { id: 9, isAdmin: false }, 'pay')).toContain('خودتان صادر و تأیید کرده‌اید');
    expect(refusalOf(own, { id: 4, isAdmin: false }, 'approve')).toBeNull();
    expect(refusalOf(own, { id: 9, isAdmin: true }, 'pay')).toBeNull();
    expect(refusalOf({ createdById: null }, { id: 9, isAdmin: false }, 'pay')).toBeNull();
    expect(refusalOf(own, null, 'pay')).toBeNull();
  });

  it('disables approve in the list for the issuer, with the reason, and leaves pay on an approved payslip', () => {
    viewer.current = { id: 9, isAdmin: false };
    renderWithQuery(<PieceworkPayrollsTab read={READ_OK} payrollsList={[payslip(1, 'draft', 9), payslip(2, 'approved', 9)]} onOpenPayrollModal={noop} onViewPayslip={noop}
      onUpdateStatus={noop} onDeletePayroll={noop} />);
    expect(button('تأیید فیش').disabled).toBe(true);
    expect(button('تأیید فیش').title).toContain('خودتان صادر کرده‌اید');
    expect(button('ثبت پرداخت').disabled).toBe(false); // approved by another user: the issuer pays it
    cleanup();
    viewer.current = { id: 4, isAdmin: false };
    renderWithQuery(<PieceworkPayrollsTab read={READ_OK} payrollsList={[payslip(1, 'draft', 9), payslip(2, 'approved', 9)]} onOpenPayrollModal={noop} onViewPayslip={noop}
      onUpdateStatus={noop} onDeletePayroll={noop} />);
    expect(button('تأیید فیش').disabled).toBe(false);
    expect(button('ثبت پرداخت').disabled).toBe(false);
  });

  it('the payslip window disables approve for the issuer, leaves pay on an approved payslip, and offers back to draft on an unpaid approved payslip', () => {
    viewer.current = { id: 9, isAdmin: false };
    const onUpdateStatus = vi.fn();
    const { unmount } = renderWithQuery(<PieceworkPayslipModal viewingPayroll={payslip(3, 'draft', 9)} onClose={noop} onUpdateStatus={onUpdateStatus} onDeletePayroll={noop} />);
    expect(button('تأیید فیش').disabled).toBe(true);
    unmount();
    renderWithQuery(<PieceworkPayslipModal viewingPayroll={payslip(4, 'approved', 9)} onClose={noop} onUpdateStatus={onUpdateStatus} onDeletePayroll={noop} />);
    expect(button('ثبت پرداخت (از خزانه)').disabled).toBe(false);
    button('بازگشت به پیش‌نویس').click();
    expect(onUpdateStatus).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }), 'draft');
  });

  it('back to draft is offered while the voucher is a draft, and disabled with the reason once it is approved or permanent (v12)', () => {
    viewer.current = { id: 4, isAdmin: false };
    for (const [voucherStatus, disabled] of [['draft', false], [null, false], ['approved', true], ['permanent', true]] as const) {
      const { unmount } = renderWithQuery(<PieceworkPayslipModal viewingPayroll={{ ...payslip(6, 'approved', 9), voucherStatus }} onClose={noop} onUpdateStatus={noop} onDeletePayroll={noop} />);
      expect(button('بازگشت به پیش‌نویس').disabled).toBe(disabled);
      expect(button('بازگشت به پیش‌نویس').title.includes('باطل و دوباره صادر')).toBe(disabled);
      unmount();
    }
  });

  it('an approval goes with the payslip the approver sees', () => {
    viewer.current = { id: 4, isAdmin: false };
    const onUpdateStatus = vi.fn();
    renderWithQuery(<PieceworkPayslipModal viewingPayroll={payslip(5, 'draft', 9)} onClose={noop} onUpdateStatus={onUpdateStatus} onDeletePayroll={noop} />);
    button('تأیید فیش').click();
    expect(onUpdateStatus).toHaveBeenCalledWith(expect.objectContaining({ id: 5, netPayable: 1000000 }), 'approved');
  });
});

// v12 (full review fixes, package 2): the last user who changed an amount follows the issuer's rule; nobody approves or pays their own payslip
describe('the last amounts editor and the person a payslip pays do not approve it (v12)', () => {
  const code = (facts: PayrollDutyFacts, who: PayrollDutyViewer, duty: PayrollDuty) => payrollDutyRefusal(facts, who, duty)?.code ?? null;

  it('the amounts editor does not approve, and pays only what another user approved', () => {
    const edited: PayrollDutyFacts = { createdById: 4, amountsEditedById: 9, status: 'draft' };
    const editor = { id: 9, isAdmin: false };
    expect(code(edited, editor, 'approve')).toBe('PAYROLL_EDITOR_CANNOT_APPROVE');
    expect(code(edited, editor, 'pay')).toBe('PAYROLL_EDITOR_CANNOT_PAY');
    expect(code({ ...edited, status: 'approved', approvedById: 6 }, editor, 'pay')).toBeNull();
    expect(code({ ...edited, status: 'approved', approvedById: 9 }, editor, 'pay')).toBe('PAYROLL_EDITOR_CANNOT_PAY');
    expect(code({ ...edited, status: 'approved', approvedById: null }, editor, 'pay')).toBe('PAYROLL_EDITOR_CANNOT_PAY');
    expect(code(edited, { id: 6, isAdmin: false }, 'approve')).toBeNull();
    expect(code(edited, { id: 9, isAdmin: true }, 'approve')).toBeNull();
  });

  it('nobody approves or pays their own payslip, whoever issued or approved it; the system admin is exempt', () => {
    const own: PayrollDutyFacts = { createdById: 4, personnelUserId: 9, status: 'approved', approvedById: 6 };
    expect(code({ ...own, status: 'draft', approvedById: null }, { id: 9, isAdmin: false }, 'approve')).toBe('PAYROLL_OWN_PAYSLIP');
    expect(code(own, { id: 9, isAdmin: false }, 'pay')).toBe('PAYROLL_OWN_PAYSLIP');
    expect(code(own, { id: 9, isAdmin: true }, 'pay')).toBeNull();
    expect(code({ ...own, personnelUserId: null }, { id: 9, isAdmin: false }, 'pay')).toBeNull();
  });

  it('the list shows the viewer own payslip with approve and pay disabled, and the reason', () => {
    viewer.current = { id: 9, isAdmin: false };
    const own = (id: number, status: PieceworkPayroll['status']) => ({ ...payslip(id, status, 4, status === 'draft' ? null : 6), personnelUserId: 9 });
    renderWithQuery(<PieceworkPayrollsTab read={READ_OK} payrollsList={[own(1, 'draft'), own(2, 'approved')]} onOpenPayrollModal={noop} onViewPayslip={noop}
      onUpdateStatus={noop} onDeletePayroll={noop} />);
    expect(button('تأیید فیش').disabled).toBe(true);
    expect(button('ثبت پرداخت').disabled).toBe(true);
    expect(button('ثبت پرداخت').title).toContain('فیش حقوق خودتان');
  });

  it('opening the viewer own paid payslip shows its payments with the void disabled', async () => {
    viewer.current = { id: 9, isAdmin: false };
    renderWithQuery(<PieceworkPayrollsTab read={READ_OK} payrollsList={[{ ...payslip(3, 'paid', 4, 6), paidAmount: 1000000, personnelUserId: 9 }]} onOpenPayrollModal={noop}
      onViewPayslip={noop} onUpdateStatus={noop} onDeletePayroll={noop} />);
    button('پرداخت‌شده').click();
    const voidButton = await screen.findByText('ابطال پرداخت') as HTMLButtonElement;
    expect(voidButton.disabled).toBe(true);
    expect(voidButton.title).toContain('فیش حقوق خودتان');
  });

  it('on a partly paid payslip the viewer without the duty opens the payments, with no payment form', async () => {
    viewer.current = { id: 9, isAdmin: false };
    renderWithQuery(<PieceworkPayrollsTab read={READ_OK} payrollsList={[{ ...payslip(4, 'partially_paid', 4, 6), paidAmount: 400000, personnelUserId: 9 }]} onOpenPayrollModal={noop}
      onViewPayslip={noop} onUpdateStatus={noop} onDeletePayroll={noop} />);
    expect(screen.queryByText('پرداخت مانده')).toBeNull();
    button('سابقهٔ پرداخت').click();
    expect(await screen.findByText(/فیش حقوق خودتان/)).toBeTruthy();
    expect(await screen.findByText('Test bank')).toBeTruthy(); // the payments are listed without a further click
    expect(screen.queryByText('ثبت تسویه کامل')).toBeNull();
  });

  it('the reason on a payslip with a payment speaks of the payment and its void, not of a return to draft', () => {
    const facts: PayrollDutyFacts = { createdById: 9, approvedById: null, status: 'approved' };
    expect(refusalOf(facts, { id: 9, isAdmin: false }, 'pay')).toContain('به پیش‌نویس برگرداند');
    for (const status of ['partially_paid', 'paid']) {
      expect(refusalOf({ ...facts, status }, { id: 9, isAdmin: false }, 'pay')).toContain('ابطال پرداختش');
      expect(refusalOf({ ...facts, status, approvedById: 9 }, { id: 9, isAdmin: false }, 'pay')).toContain('ابطال پرداختش');
    }
  });
});
