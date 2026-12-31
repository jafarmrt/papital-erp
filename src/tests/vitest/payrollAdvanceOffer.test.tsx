import type { FormEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  isAbortError: (err: unknown) => (err as { name?: string } | null)?.name === 'AbortError',
}));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ userPermissions: { isAdmin: true, permissions: [] } }) }));
vi.mock('../../hooks/usePieceworkPermissions', () => ({
  usePieceworkPermissions: () => ({ canManageTasks: true, canLog: true, canIssuePayroll: true, canPay: true }),
}));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});

import { usePiecework } from '../../hooks/usePiecework';
import { suggestedAdvanceDeduction } from '../../hooks/usePayrollAdvanceDeduction';
import { EMPTY_STATUTORY_ENTRY } from '../../lib/payroll/statutoryForm';
import { PieceworkPayrollModal } from '../../components/piecework/PieceworkPayrollModal';
import { renderWithQuery } from './helpers/queryWrapper';

// v12, request 13: «کسر مساعده» of the payslip issue form starts with what the colleague owes, at most the payslip's net

let hook: ReturnType<typeof usePiecework>;
const noop = () => undefined;
function Probe() {
  hook = usePiecework();
  return (
    <PieceworkPayrollModal
      isOpen={hook.isPayrollModalOpen} onClose={noop} onSubmit={noop} personnelSelectOptions={[]}
      payrollPersonnelId={hook.payrollPersonnelId} setPayrollPersonnelId={noop} payrollStartDate={hook.payrollStartDate} setPayrollStartDate={noop}
      payrollEndDate={hook.payrollEndDate} setPayrollEndDate={noop} payrollBonuses={0} setPayrollBonuses={noop}
      payrollDeductions={0} setPayrollDeductions={noop} payrollNotes="" setPayrollNotes={noop}
      payrollPreviewLogs={hook.payrollPreviewLogs} payrollPreviewRead={hook.payrollPreviewRead}
      advanceDeduction={hook.payrollAdvance.value} setAdvanceDeduction={hook.payrollAdvance.setValue} advanceOffer={hook.payrollAdvance}
    />
  );
}

const ADVANCES: Record<number, number> = { 5: 300, 6: 5000 };
let balanceFails = false;
function answer() {
  fetchJson.mockImplementation((url: string, init?: { method?: string }) => {
    if (init?.method) return Promise.resolve({ payrollNumber: 'P-1' });
    if (url === '/personnel') return Promise.resolve([{ id: 5, fullName: 'رضا', salaryType: 'piecework' }, { id: 6, fullName: 'سارا', salaryType: 'piecework' }]);
    const balance = /^\/piecework\/personnel\/(\d+)\/advance-balance$/.exec(url);
    if (balance) return balanceFails ? Promise.reject(new Error('the balance could not be read')) : Promise.resolve({ outstandingAdvance: ADVANCES[Number(balance[1])], runningAccountDebt: 0 });
    // 100 of insurance and 20 of tax come off the net; the employer's share does not
    if (url.startsWith('/piecework/statutory-preview')) return Promise.resolve({ suggestion: { employeeInsurance: '100', employerInsurance: '230', incomeTax: '20' }, warning: null, covered: { insurance: true, tax: true } });
    if (url.startsWith('/piecework/logs/summary')) return Promise.resolve({ totalAmount: 0, pendingAmount: 0, logCount: 0, projects: [] });
    if (url.startsWith('/piecework/logs?')) return Promise.resolve(url.includes('limit=') ? { data: [], total: 0, page: 1, limit: 100, totalAmount: 0 } : [{ id: 1, totalAmount: 1000, status: 'pending' }]);
    return Promise.resolve([]);
  });
}
async function openFor(personnelId: number) {
  answer();
  renderWithQuery(<Probe />);
  await waitFor(() => expect(hook.loading).toBe(false));
  act(() => hook.handleOpenPayrollModal());
  act(() => { hook.setPayrollPersonnelId(personnelId); hook.setPayrollStartDate('1405/05/01'); hook.setPayrollEndDate('1405/05/31'); });
  await waitFor(() => expect(hook.payrollAdvance.waiting).toBe(false));
}
const field = () => screen.getByPlaceholderText('مبلغی که از مساعده قبلی پرسنل کسر می‌شود') as HTMLInputElement;

afterEach(() => { cleanup(); fetchJson.mockReset(); balanceFails = false; });

describe('advance deduction offered on the payslip form', () => {
  it('is what the colleague owes, and the issued payslip sends it', async () => {
    await openFor(5);
    await waitFor(() => expect(hook.payrollAdvance.value).toBe(300));
    await act(async () => { await hook.handleGeneratePayroll({ preventDefault: noop } as FormEvent); });
    const sent = fetchJson.mock.calls.find(c => c[0] === '/piecework/payrolls' && c[1]?.method === 'POST');
    expect(JSON.parse(String(sent?.[1].body))).toMatchObject({ personnelId: 5, advanceDeduction: 300 });
  });

  it('is at most the net of the payslip, after insurance, tax, deductions and the running account', async () => {
    await openFor(6);
    await waitFor(() => expect(hook.payrollAdvance.value).toBe(880));
    expect(screen.getByText(/بقیهٔ مساعده برای فیش بعدی می‌ماند/)).toBeTruthy();
    act(() => { hook.setPayrollDeductions(80); hook.setPayrollRunningDeduction(50); });
    await waitFor(() => expect(hook.payrollAdvance.value).toBe(750));
  });

  it('stays what the user wrote, zero too, until another colleague is chosen or the button brings the offer back', async () => {
    await openFor(6);
    await waitFor(() => expect(hook.payrollAdvance.value).toBe(880));
    fireEvent.change(field(), { target: { value: '' } });
    expect(hook.payrollAdvance.value).toBe(0);
    act(() => hook.setPayrollBonuses(500));
    await waitFor(() => expect(hook.payrollAdvance.suggested).toBe(1380));
    expect(hook.payrollAdvance.value).toBe(0);
    fireEvent.click(screen.getByText(/اعمال مانده مساعده/));
    await waitFor(() => expect(hook.payrollAdvance.value).toBe(1380));
    act(() => hook.payrollAdvance.setValue(7));
    // the next payslip of the same colleague starts with the offer again, not with that amount
    act(() => hook.handleOpenPayrollModal());
    act(() => { hook.setPayrollPersonnelId(6); hook.setPayrollStartDate('1405/05/01'); hook.setPayrollEndDate('1405/05/31'); });
    await waitFor(() => expect(hook.payrollAdvance.value).toBe(880));
    act(() => hook.payrollAdvance.setValue(7));
    act(() => hook.setPayrollPersonnelId(5));
    await waitFor(() => expect(hook.payrollAdvance.value).toBe(300));
  });

  it('says so when the balance could not be read, and offers nothing', async () => {
    balanceFails = true;
    await openFor(5);
    expect(hook.payrollAdvance.value).toBe(0);
    expect(screen.getByText(/مانده مساعده این پرسنل از سرور خوانده نشد/)).toBeTruthy();
  });

  it('is nothing before the period is chosen or when the payslip has no net left', () => {
    const form = { gross: 100, deductions: 0, runningDeduction: 0, statutory: EMPTY_STATUTORY_ENTRY };
    expect(suggestedAdvanceDeduction(50, form, false, undefined)).toBe(0);
    expect(suggestedAdvanceDeduction(50, { ...form, deductions: 100 }, true, undefined)).toBe(0);
    expect(suggestedAdvanceDeduction(50, form, true, undefined)).toBe(50);
    // a typed insurance counts instead of the suggested one
    expect(suggestedAdvanceDeduction(100, { ...form, statutory: { ...EMPTY_STATUTORY_ENTRY, employeeInsurance: '۳۰' } }, true, { employeeInsurance: '7', employerInsurance: '0', incomeTax: '0' })).toBe(70);
  });
});
