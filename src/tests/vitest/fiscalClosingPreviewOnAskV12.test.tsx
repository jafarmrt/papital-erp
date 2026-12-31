import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { fetchJson, toastFn } = vi.hoisted(() => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { fetchJson: vi.fn(), toastFn: t };
});
vi.mock('../../api', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  isAbortError: (err: unknown) => (err as { name?: string } | null)?.name === 'AbortError',
}));
vi.mock('react-hot-toast', () => ({ default: toastFn, toast: toastFn, Toaster: () => null }));
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: (key: string) => key === 'accounting.fiscal_close' }));

import { FiscalYearClosingTab } from '../../components/accounting/FiscalYearClosingTab';
import { askClosingPreview } from './helpers/fiscalClosingPreview';

/** Persian text the tests compare with, kept apart from the assertions (AGENTS §1.8, terminal English) */
const SHOWN = {
  ask: 'محاسبه پیش‌نمایش',
  again: 'محاسبه مجدد',
  hint: 'برای دیدن حساب‌هایی که با سال مالی ۱۴۰۳ بسته می‌شوند',
  hint1404: 'برای دیدن حساب‌هایی که با سال مالی ۱۴۰۴ بسته می‌شوند',
  nothingLeft: 'سال‌های تمام‌شده یا بسته‌اند یا سندی ندارند',
  pickYear: 'سالی برگزیده نشده',
  calculated: 'پیش‌نمایش بستن سال مالی ۱۴۰۳ با موفقیت محاسبه شد.',
  run1403: 'اجرای قطعی بستن سال مالی ۱۴۰۳',
  run1404: 'اجرای قطعی بستن سال مالی ۱۴۰۴',
  confirm: /تأیید و بستن قطعی سال مالی/,
  closed1403: 'سال مالی ۱۴۰۳ با موفقیت بسته شد!',
} as const;

const yearRow = (year: number, hasVouchers: boolean, status = 'open') => ({ year, status, hasVouchers, closedAt: null, closedBy: null });
const preview = (year: number) => ({
  year, closingDate: '', openingDateNewYear: '', totalRevenues: 0, totalCostOfSales: 0, totalExpenses: 0,
  totalTemporaryDebit: 0, totalTemporaryCredit: 0, netProfit: 0, isProfit: true, temporaryAccounts: [], permanentAccounts: [],
  summaryVouchersPreview: [], draftVouchers: [], draftVoucherCount: 0, yearEnded: true, earlierOpenYears: [],
});
const twoOpenYears = { currentYear: 1405, years: [yearRow(1403, true), yearRow(1404, true)], defaultYear: 1403, reopenableYear: null };

let yearsInfo: unknown;
let previewAnswer: (year: number) => Promise<unknown>;
const renderTab = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><FiscalYearClosingTab /></QueryClientProvider>,
);
const previewUrls = () => fetchJson.mock.calls.map(([u]) => String(u)).filter(u => u.startsWith('/accounting/fiscal-closing/preview?'));
const yearPicker = () => screen.getByRole('combobox') as HTMLSelectElement;
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });

beforeEach(() => {
  yearsInfo = twoOpenYears;
  previewAnswer = async year => preview(year);
  toastFn.success.mockReset();
  toastFn.error.mockReset();
  fetchJson.mockReset();
  fetchJson.mockImplementation(async (url: string) => {
    if (url === '/accounting/fiscal-closing/years') return yearsInfo;
    if (url === '/accounting/fiscal-closing/execute') return { success: true, message: 'closed', closingVouchers: [] };
    const m = /^\/accounting\/fiscal-closing\/preview\?year=(\d+)/.exec(url);
    return m ? previewAnswer(Number(m[1])) : [];
  });
});
afterEach(() => { cleanup(); });

// v12: opening the year-closing tab calculated a preview nobody asked for and announced its success, also for a year
// without a single voucher
describe('the closing preview is calculated only when asked for (v12)', () => {
  it('opening the tab calculates and announces nothing; the button does both', async () => {
    renderTab();
    expect(await screen.findByText(new RegExp(SHOWN.hint))).toBeTruthy();
    await settle();
    expect(yearPicker().value).toBe('1403');
    expect(previewUrls()).toHaveLength(0);
    expect(toastFn.success).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: SHOWN.ask }));
    expect(await screen.findByText(SHOWN.run1403)).toBeTruthy();
    expect(previewUrls()).toHaveLength(1);
    await waitFor(() => expect(toastFn.success).toHaveBeenCalledWith(SHOWN.calculated));
    expect(screen.getByRole('button', { name: SHOWN.again })).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('picking a year shows its preview without a message, and never the figures of the earlier year under it', async () => {
    renderTab();
    await askClosingPreview();
    expect(await screen.findByText(SHOWN.run1403)).toBeTruthy();
    toastFn.success.mockReset();

    let answer!: (value: unknown) => void;
    previewAnswer = () => new Promise(resolve => { answer = resolve; });
    fireEvent.change(yearPicker(), { target: { value: '1404' } });
    await waitFor(() => expect(previewUrls()).toHaveLength(2));
    expect(screen.queryByText(SHOWN.run1404)).toBeNull();
    await act(async () => { answer(preview(1404)); });
    expect(await screen.findByText(SHOWN.run1404)).toBeTruthy();
    expect(toastFn.success).not.toHaveBeenCalled();
  });

  it('a failed preview of another year leaves no figures of the earlier year, only the way to ask again', async () => {
    renderTab();
    await askClosingPreview();
    expect(await screen.findByText(SHOWN.run1403)).toBeTruthy();

    previewAnswer = () => Promise.reject(new Error('preview failed'));
    fireEvent.change(yearPicker(), { target: { value: '1404' } });
    await waitFor(() => expect(toastFn.error).toHaveBeenCalled());
    expect(await screen.findByText(new RegExp(SHOWN.hint1404))).toBeTruthy();
    expect(screen.queryByText(SHOWN.run1403)).toBeNull();
    expect(screen.queryByText(SHOWN.run1404)).toBeNull();
    expect((screen.getByRole('button', { name: SHOWN.ask }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('with no year left to close none is chosen, and an empty year is previewed only when picked', async () => {
    yearsInfo = { currentYear: 1405, years: [yearRow(1403, true, 'closed'), yearRow(1404, false)], defaultYear: null, reopenableYear: 1403 };
    renderTab();
    expect(await screen.findByText(new RegExp(SHOWN.nothingLeft))).toBeTruthy();
    expect(yearPicker().value).toBe('');
    expect(screen.getByRole('option', { name: SHOWN.pickYear })).toBeTruthy();
    expect((screen.getByRole('button', { name: SHOWN.ask }) as HTMLButtonElement).disabled).toBe(true);
    expect(previewUrls()).toHaveLength(0);

    fireEvent.change(yearPicker(), { target: { value: '1404' } });
    expect(await screen.findByText(SHOWN.run1404)).toBeTruthy();
  });

  it('after a year is closed the result stays under its own year while the server names the next one', async () => {
    renderTab();
    await askClosingPreview();
    fireEvent.click(await screen.findByText(SHOWN.run1403));
    yearsInfo = { currentYear: 1405, years: [yearRow(1403, true, 'closed'), yearRow(1404, true)], defaultYear: 1404, reopenableYear: 1403 };
    fireEvent.click(screen.getByRole('button', { name: SHOWN.confirm }));
    expect(await screen.findByText(SHOWN.closed1403)).toBeTruthy();
    await settle();
    expect(screen.getByText(SHOWN.closed1403)).toBeTruthy();
    expect(yearPicker().value).toBe('1403');
    expect(previewUrls()).toHaveLength(1);
  });
});
