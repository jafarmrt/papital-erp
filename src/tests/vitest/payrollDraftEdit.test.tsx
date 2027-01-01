import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithQuery } from './helpers/queryWrapper';

const calls: Array<{ url: string; options?: { method?: string; body?: string } }> = [];
const refusal: { current: Error | null } = { current: null };
vi.mock('../../api', () => ({
  fetchJson: async (url: string, options?: { method?: string; body?: string }) => {
    calls.push({ url, options });
    if (options?.method === 'PUT' && refusal.current) throw refusal.current;
    return {};
  },
}));
vi.mock('../../contexts/AuthContext', async () => ({
  ...(await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext')),
  useViewerIdentity: () => ({ id: 3, isAdmin: false }),
}));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});
const permissions = { current: { canManageTasks: false, canLog: false, canIssuePayroll: true, canApprovePayroll: false, canPay: false } };
vi.mock('../../hooks/usePieceworkPermissions', () => ({ usePieceworkPermissions: () => permissions.current }));

import { PieceworkPayrollsTab } from '../../components/piecework/PieceworkPayrollsTab';
import type { PieceworkPayroll } from '../../types';
import { READ_OK } from './helpers/readStates';

afterEach(() => { cleanup(); calls.length = 0; refusal.current = null; });

const noop = () => undefined;
const saveReady = () => waitFor(() => expect((screen.getByText('ذخیره فیش پیش‌نویس').closest('button') as HTMLButtonElement).disabled).toBe(false));
const payslip = (id: number, status: PieceworkPayroll['status']): PieceworkPayroll => ({
  id, payrollNumber: `PAY-${id}`, personnelId: 5, personnelName: 'کارگر', startDate: '2026-08-23', endDate: '2026-09-22', title: 'فیش',
  totalPieceworkAmount: 1000000, totalBonuses: 0, totalDeductions: 0, netPayable: 1000000, paidAmount: 0, status, createdById: 9, version: 7,
});

// v10.0.200 (TD-1242, payroll duties plan §3.1 item 3): a draft payslip is edited from the list with the issue key
describe('editing a draft payslip (TD-1242)', () => {
  it('offers the edit only on a draft, only to the issue key holder, and sends the amounts', async () => {
    const onReload = vi.fn();
    renderWithQuery(<PieceworkPayrollsTab read={READ_OK} payrollsList={[payslip(1, 'draft'), payslip(2, 'approved')]} onOpenPayrollModal={noop} onViewPayslip={noop}
      onUpdateStatus={noop} onDeletePayroll={noop} onReload={onReload} />);
    const edits = screen.getAllByLabelText('ویرایش فیش پیش‌نویس');
    expect(edits).toHaveLength(1);
    fireEvent.click(edits[0]);
    fireEvent.change(screen.getByLabelText('پاداش / مزایا (ریال)'), { target: { value: '250000' } });
    fireEvent.change(screen.getByLabelText('سایر کسورات (ریال)'), { target: { value: '40000' } });
    const save = screen.getByText('ذخیره فیش پیش‌نویس').closest('button') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('شرح سایر کسورات'), { target: { value: 'قسط وام' } });
    // v12 evaluation: the save waits for the sales commission of the payslip
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(onReload).toHaveBeenCalled());
    const put = calls.find(c => c.options?.method === 'PUT');
    expect(put?.url).toBe('/piecework/payrolls/1');
    expect(JSON.parse(put?.options?.body ?? '{}')).toEqual({ version: 7, title: 'فیش', bonuses: 250000, deductions: 40000, deductionsDescription: 'قسط وام', advanceDeduction: 0, runningAccountDeduction: 0 });
  });

  it('shows only the insurance or tax somebody changed, and an emptied one is calculated again (v12)', async () => {
    const changed: PieceworkPayroll = { ...payslip(1, 'draft'), employeeInsurance: '4465195.0000', employerInsurance: '14671355.0000', incomeTax: '0.0000',
      statutoryOverrideReason: 'نامه', statutoryCalculated: { employeeInsurance: '4465195', employerInsurance: '14671355', incomeTax: '6500000' } };
    const bodyAfter = async (change: () => void) => {
      calls.length = 0;
      const onReload = vi.fn();
      renderWithQuery(<PieceworkPayrollsTab read={READ_OK} payrollsList={[changed]} onOpenPayrollModal={noop} onViewPayslip={noop} onUpdateStatus={noop} onDeletePayroll={noop} onReload={onReload} />);
      fireEvent.click(screen.getByLabelText('ویرایش فیش پیش‌نویس'));
      expect((screen.getByLabelText('بیمه سهم کارگر (ریال)') as HTMLInputElement).value).toBe('');
      change();
      await saveReady();
      fireEvent.click(screen.getByText('ذخیره فیش پیش‌نویس'));
      await waitFor(() => expect(onReload).toHaveBeenCalled());
      cleanup();
      return JSON.parse(calls.find(c => c.options?.method === 'PUT')?.options?.body ?? '{}') as Record<string, unknown>;
    };
    const kept = await bodyAfter(noop);
    expect([Number(kept.incomeTax), kept.statutoryOverrideReason]).toEqual([0, 'نامه']);
    expect(Object.keys(kept)).not.toContain('employeeInsurance');
    const emptied = await bodyAfter(() => fireEvent.change(screen.getByLabelText('مالیات حقوق (ریال)'), { target: { value: '' } }));
    expect(emptied.incomeTax).toBeNull();
    expect(Object.keys(emptied)).not.toContain('statutoryOverrideReason');
  });

  it('an edit refused because the payslip changed reads the list again and keeps the form open (v12)', async () => {
    refusal.current = Object.assign(new Error('payslip changed'), { code: 'OCC_CONFLICT' });
    const onReload = vi.fn();
    renderWithQuery(<PieceworkPayrollsTab read={READ_OK} payrollsList={[payslip(1, 'draft')]} onOpenPayrollModal={noop} onViewPayslip={noop}
      onUpdateStatus={noop} onDeletePayroll={noop} onReload={onReload} />);
    fireEvent.click(screen.getByLabelText('ویرایش فیش پیش‌نویس'));
    await saveReady();
    fireEvent.click(screen.getByText('ذخیره فیش پیش‌نویس'));
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(screen.getByText('ذخیره فیش پیش‌نویس')).toBeTruthy();
  });

  it('hides the edit without the issue key', () => {
    permissions.current = { ...permissions.current, canIssuePayroll: false };
    renderWithQuery(<PieceworkPayrollsTab read={READ_OK} payrollsList={[payslip(1, 'draft')]} onOpenPayrollModal={noop} onViewPayslip={noop} onUpdateStatus={noop} onDeletePayroll={noop} />);
    expect(screen.queryByLabelText('ویرایش فیش پیش‌نویس')).toBeNull();
  });
});
