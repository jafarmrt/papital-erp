import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithQuery } from './helpers/queryWrapper';
import type { PayrollMonthEntry, PayrollMonthRow } from '../../lib/payroll/payrollMonthIssue';
import type { PieceworkPayroll } from '../../types';

const viewer = { current: { id: 4, isAdmin: false } as { id: number; isAdmin: boolean } | null };
const sent: Array<{ url: string; body: { month?: number; entries?: unknown; rows?: unknown; payslips?: unknown } | null }> = [];
const answers: { rows: (entries: PayrollMonthEntry[]) => PayrollMonthRow[]; issue: () => unknown; approve: () => unknown } = { rows: () => [], issue: () => ({}), approve: () => ({}) };
vi.mock('../../contexts/AuthContext', async () => ({
  ...(await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext')), useViewerIdentity: () => viewer.current,
}));
vi.mock('../../api', () => ({
  fetchJson: async (url: string, options?: { body?: string }) => {
    const body = options?.body ? JSON.parse(options.body) : null;
    sent.push({ url, body });
    if (url.endsWith('/month/preview')) return { year: body.year, month: body.month, startDate: '', endDate: '', rows: answers.rows(body.entries) };
    if (url.endsWith('/payrolls/month')) return answers.issue();
    if (url.endsWith('/approve-selected')) return answers.approve();
    return {};
  },
}));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});
vi.mock('../../hooks/usePieceworkPermissions', () => ({
  usePieceworkPermissions: () => ({ canManageTasks: true, canLog: true, canIssuePayroll: true, canApprovePayroll: true, canPay: true }),
}));
const confirm = vi.fn(async (_opts: { message: string }) => true);
vi.mock('../../components/ConfirmDialogHost', () => ({ confirmAction: (opts: { message: string }) => confirm(opts) }));
const toasts: string[] = [];
vi.mock('react-hot-toast', () => {
  const toast = Object.assign((text: string) => { toasts.push(text); }, { success: (text: string) => { toasts.push(text); }, error: (text: string) => { toasts.push(text); } });
  return { default: toast, toast };
});

import { PayrollMonthIssueModal } from '../../components/piecework/PayrollMonthIssueModal';
import { PieceworkPayrollsTab } from '../../components/piecework/PieceworkPayrollsTab';
import { READ_OK } from './helpers/readStates';

/** v12, request 22: «صدور فیش‌های ماه» and «تأیید انتخاب‌شده‌ها» on screen; the figures themselves are the server's (regression payroll_month) */
const row = (personnelId: number, over: Partial<PayrollMonthRow> = {}): PayrollMonthRow => ({
  personnelId, fullName: `همکار ${personnelId}`, payslips: [], problem: null, nothingLeft: false, outstandingAdvance: 0, runningAccountDebt: 0, warnings: [],
  figures: { workCount: 1, work: 1000, fixed: 0, bonuses: 0, commission: 0, deductions: 0, employeeInsurance: 0, incomeTax: 0, advanceDeduction: 0, runningAccountDeduction: 0, net: 1000 }, ...over,
});
const withNet = (net: number, advanceDeduction = 0) => ({ ...row(0).figures!, net, advanceDeduction });
const CHANGED_NET = 'همکار 1: خالص فیش عوض شده است';
const issueButton = () => screen.getByRole<HTMLButtonElement>('button', { name: /فیش پیش‌نویس|در حال محاسبه/ });
const tickOf = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `صدور فیش ${name}` });
const previews = () => sent.filter(s => s.url.endsWith('/month/preview'));

beforeEach(() => { sent.length = 0; toasts.length = 0; confirm.mockClear(); viewer.current = { id: 4, isAdmin: false }; });
afterEach(cleanup);

async function openMonth(onIssued = vi.fn(), onClose = vi.fn()) {
  renderWithQuery(<PayrollMonthIssueModal onClose={onClose} onIssued={onIssued} />);
  fireEvent.change(screen.getByRole('combobox', { name: 'ماه' }), { target: { value: '5' } });
  await waitFor(() => expect(issueButton().textContent).not.toContain('در حال محاسبه'));
  return { onIssued, onClose };
}

describe('the window that issues a month of payslips (request 22)', () => {
  it('reads nothing before a month is chosen, then ticks everyone without a payslip of the month and issues the ticked ones with the net on screen', async () => {
    answers.rows = () => [row(1), row(2, { payslips: [{ id: 9, payrollNumber: 'PAY-9', status: 'draft' }], figures: withNet(300) }), row(3, { payslips: [{ id: 8, payrollNumber: 'PAY-8', status: 'approved' }], nothingLeft: true, figures: null }), row(4, { outstandingAdvance: 900, figures: withNet(400, 600) })];
    answers.issue = () => ({ payslips: [{}, {}], totalNet: 1400 });
    renderWithQuery(<PayrollMonthIssueModal onClose={vi.fn()} onIssued={vi.fn()} />);
    expect(sent).toHaveLength(0);
    cleanup();
    const { onIssued, onClose } = await openMonth();
    expect([tickOf('همکار 1').checked, tickOf('همکار 2').checked, tickOf('همکار 3').checked, tickOf('همکار 4').checked]).toEqual([true, false, false, true]);
    expect(tickOf('همکار 3').disabled).toBe(true);
    expect(screen.getByText(/فیش PAY-۹ این ماه/)).toBeTruthy();
    expect(screen.getByText('۱٬۴۰۰ ریال')).toBeTruthy();
    fireEvent.click(issueButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onIssued).toHaveBeenCalledTimes(1);
    const body = sent.find(s => s.url.endsWith('/payrolls/month'))?.body;
    expect(body?.month).toBe(5);
    expect(body?.rows).toEqual([{ personnelId: 1, advanceDeduction: 0, expectedNetPayable: 1000 }, { personnelId: 4, advanceDeduction: 600, expectedNetPayable: 400 }]);
    expect(toasts.join()).toContain('۲ فیش پیش‌نویس صادر شد');
  });

  it('works the row out again on the server after a change, and does not issue before that answer', async () => {
    answers.rows = entries => [row(1, { figures: withNet(1000 + Number(entries.find(e => e.personnelId === 1)?.bonuses ?? 0)) })];
    await openMonth();
    fireEvent.change(screen.getByRole('textbox', { name: 'پاداش همکار 1' }), { target: { value: '500' } });
    expect(issueButton().disabled).toBe(true);
    await waitFor(() => expect(screen.getByText('۱٬۵۰۰ ریال')).toBeTruthy());
    await waitFor(() => expect(issueButton().disabled).toBe(false));
    expect(previews().at(-1)?.body?.entries).toEqual([{ personnelId: 1, bonuses: 500 }]);
    // another month starts anew
    fireEvent.change(screen.getByRole('combobox', { name: 'ماه' }), { target: { value: '6' } });
    await waitFor(() => expect(previews().at(-1)?.body).toMatchObject({ month: 6, entries: [] }));
  });

  it('shows why a payslip cannot be issued beside the name and issues only once that person is unticked', async () => {
    answers.rows = () => [row(1), row(2, { figures: null, problem: 'تاریخ پایان همکاری را ثبت کنید.' })];
    await openMonth();
    expect(screen.getByText('تاریخ پایان همکاری را ثبت کنید.')).toBeTruthy();
    expect(issueButton().disabled).toBe(true);
    fireEvent.click(tickOf('همکار 2'));
    expect(issueButton().disabled).toBe(false);
  });

  it('issues nothing while a box holds an amount that is not a number, and says so on that box', async () => {
    answers.rows = () => [row(1), row(2)];
    answers.issue = () => ({ payslips: [], totalNet: 0 });
    await openMonth();
    for (const label of ['پاداش همکار 1', 'سایر کسورات همکار 2']) {
      const box = screen.getByRole<HTMLInputElement>('textbox', { name: label });
      fireEvent.change(box, { target: { value: '12a5' } });
      await waitFor(() => expect(issueButton().disabled).toBe(false));
      fireEvent.click(issueButton());
      expect(box.validity.valid).toBe(false);
      expect(document.activeElement).toBe(box);
      expect(sent.filter(s => s.url.endsWith('/payrolls/month'))).toHaveLength(0);
      fireEvent.change(box, { target: { value: '500' } });
    }
    await waitFor(() => expect(issueButton().disabled).toBe(false));
    fireEvent.click(issueButton());
    await waitFor(() => expect(sent.filter(s => s.url.endsWith('/payrolls/month'))).toHaveLength(1));
  });

  it('is not held back by an invalid amount in the box of someone whose payslip was issued meanwhile', async () => {
    answers.rows = entries => [row(1), entries.length ? row(2, { figures: null, nothingLeft: true, payslips: [{ id: 9, payrollNumber: 'PAY-9', status: 'draft' }] }) : row(2)];
    answers.issue = () => ({ payslips: [], totalNet: 0 });
    await openMonth();
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'پاداش همکار 2' });
    fireEvent.change(box, { target: { value: '12a5' } });
    await waitFor(() => expect(box.disabled).toBe(true));
    await waitFor(() => expect(issueButton().disabled).toBe(false));
    fireEvent.click(issueButton());
    await waitFor(() => expect(sent.at(-1)?.body?.rows ?? []).toHaveLength(1));
  });

  it('keeps the window open with the server\'s refusal and reads the rows again', async () => {
    answers.rows = () => [row(1, { warnings: ['نرخ سال ثبت نشده'] }), row(2, { warnings: ['نرخ سال ثبت نشده', 'فقط این نفر'] })];
    answers.issue = () => { throw new Error(CHANGED_NET); };
    const { onClose } = await openMonth();
    expect(screen.getAllByText('نرخ سال ثبت نشده')).toHaveLength(1);
    expect(screen.getByText('فقط این نفر')).toBeTruthy();
    const before = previews().length;
    fireEvent.click(issueButton());
    expect(await screen.findByText('همکار 1: خالص فیش عوض شده است')).toBeTruthy();
    await waitFor(() => expect(previews().length).toBeGreaterThan(before));
    expect(onClose).not.toHaveBeenCalled();
  });
});

const payslip = (id: number, over: Partial<PieceworkPayroll> = {}): PieceworkPayroll => ({
  id, payrollNumber: `PAY-${id}`, personnelId: id, personnelName: `همکار ${id}`, startDate: '2026-07-23', endDate: '2026-08-22', title: '', version: 3,
  totalPieceworkAmount: 1000, totalBonuses: 0, totalDeductions: 0, netPayable: 1000, paidAmount: 0, status: 'draft', createdById: 9, approvedById: null, ...over,
});
const noop = () => undefined;
const tab = (list: PieceworkPayroll[], onReload = vi.fn()) => (
  <PieceworkPayrollsTab read={READ_OK} payrollsList={list} onOpenPayrollModal={noop} onViewPayslip={noop} onUpdateStatus={noop} onDeletePayroll={noop} onReload={onReload} />
);
const pick = (id: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `انتخاب فیش PAY-${id} برای تأیید` });

describe('the ticks and the button that approves the selected drafts (request 22)', () => {
  it('approves the ticked drafts after a question with their count and net sum, each with the version and net on screen', async () => {
    answers.approve = () => ({ payslips: [{}, {}], totalNet: 3000 });
    const onReload = vi.fn();
    renderWithQuery(tab([payslip(1), payslip(2, { netPayable: 2000 }), payslip(3, { status: 'approved', approvedById: 4 })], onReload));
    expect(screen.queryByText('تأیید انتخاب‌شده‌ها')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'انتخاب همهٔ فیش‌های پیش‌نویس' }));
    fireEvent.click(screen.getByText('تأیید انتخاب‌شده‌ها'));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
    expect(confirm.mock.calls[0][0].message).toContain('۲ فیش با جمع خالص ۳٬۰۰۰ ریال');
    expect(sent.at(-1)?.body?.payslips).toEqual([{ id: 1, version: 3, expectedNetPayable: 1000 }, { id: 2, version: 3, expectedNetPayable: 2000 }]);
    expect(toasts.join()).toContain('۲ فیش تأیید شد');
  });

  it('gives no tick to a payslip the user issued or their own, with the reason on screen', () => {
    renderWithQuery(tab([payslip(1, { createdById: 4 }), payslip(2, { personnelUserId: 4 }), payslip(5)]));
    expect([pick('۱').disabled, pick('۲').disabled, pick('۵').disabled]).toEqual([true, true, false]);
    expect(within(pick('۱').closest('tr')!).getByText(/خودتان صادر کرده‌اید/)).toBeTruthy();
    expect(within(pick('۲').closest('tr')!).getByText(/حقوق خودتان است/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'انتخاب همهٔ فیش‌های پیش‌نویس' }));
    expect([pick('۱').checked, pick('۵').checked]).toEqual([false, true]);
  });

  it('drops the tick of a payslip that changed, and approves nothing when the question is refused', async () => {
    const { rerender } = renderWithQuery(tab([payslip(1), payslip(2)]));
    fireEvent.click(pick('۱'));
    fireEvent.click(pick('۲'));
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByText('تأیید انتخاب‌شده‌ها'));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(sent.filter(s => s.url.endsWith('/approve-selected'))).toHaveLength(0);
    rerender(tab([payslip(1, { version: 4 }), payslip(2)]));
    expect([pick('۱').checked, pick('۲').checked]).toEqual([false, true]);
  });
});
