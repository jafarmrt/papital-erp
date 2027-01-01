import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

/**
 * Full review, package 9: a wide report prints on landscape paper with the shared heading (company, period, page number),
 * and the heading and the buttons of the accounting page stay off the paper.
 */
vi.mock('../../api', () => ({
  fetchJson: vi.fn(() => Promise.resolve([])),
  getAuthToken: () => null,
  isAbortError: () => false,
}));
vi.mock('../../hooks/useCompanyName', () => ({ useCompanyName: () => 'کارگاه آزمون' }));
vi.mock('../../components/common/JalaliDateInput', () => ({
  JalaliDateInput: ({ value, onChange, placeholder }: { value: string; onChange: (iso: string) => void; placeholder?: string }) => (
    <input aria-label={placeholder} value={value} onChange={e => onChange(e.target.value)} />
  ),
}));

import { fetchJson } from '../../api';
import { FinancialReportsTab } from '../../components/accounting/FinancialReportsTab';
import { useAccountingReports } from '../../hooks/useAccountingReports';
import { TRIAL_BALANCE_REPORT } from '../../hooks/accounting/useFinancialReportQueries';
import { useOnDemandReport } from '../../hooks/accounting/useOnDemandReport';
import type { Account } from '../../types';
import { codeInText, formatPersianDate } from '../../utils';
import { REPORT_READS_OK } from './helpers/readStates';

afterEach(cleanup);
const nothing = vi.fn(async () => {});
const heading = () => screen.getByTestId('report-print-header');

const ACCOUNTS = [{ id: 11, code: '1101', name: 'صندوق', level: 'subsidiary' }, { id: 12, code: '1102', name: 'بانک', level: 'subsidiary' }] as Account[];

function Reports() {
  const reports = useAccountingReports();
  return (
    <FinancialReportsTab
      reads={REPORT_READS_OK} shownReports={reports.shownReports} accounts={ACCOUNTS} trialBalance={reports.trialBalance} incomeStatement={null} balanceSheet={null} ledgerReport={null} loading={reports.reportsLoading}
      onFetchTrialBalance={reports.fetchTrialBalance} onFetchIncomeStatement={nothing} onFetchBalanceSheet={nothing} onFetchLedger={reports.fetchLedger} onLedgerPageChange={nothing}
    />
  );
}

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Reports />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('printing the financial reports', () => {
  it('the trial balance has the shared heading, on landscape paper from four columns on', () => {
    open();
    expect(heading().textContent).toContain('کارگاه آزمون');
    expect(heading().textContent).toContain('تراز آزمایشی ۴ ستونی حساب‌ها');
    expect(heading().textContent).toContain('آغاز دفاتر تا امروز');
    expect(heading().className).toContain('print-report-wide');
    fireEvent.click(screen.getByText('۲ ستونی'));
    expect(heading().className).toContain('print-report');
    expect(heading().className).not.toContain('print-report-wide');
  });

  it('the heading names the period that was read, not a date typed since, and what narrows the rows', async () => {
    open();
    fireEvent.change(screen.getByLabelText('از تاریخ...'), { target: { value: '2026-04-21' } });
    expect(heading().textContent).toContain('آغاز دفاتر');
    fireEvent.click(screen.getByText('اعمال تاریخ'));
    await waitFor(() => expect(heading().textContent).toContain(formatPersianDate('2026-04-21')));
    fireEvent.change(screen.getByPlaceholderText(/جست‌وجوی سریع کد/), { target: { value: 'بانک' } });
    expect(heading().textContent).toContain('«بانک»');
  });

  it('until the rows of another level come, the totals and the heading are of the level on screen', async () => {
    const row = (accountId: number, level: string, amount: number) => ({
      accountId, code: String(accountId), name: `حساب ${accountId}`, level, accountType: 'asset', nature: 'debit',
      debitTurnover: amount, creditTurnover: amount, totalDebit: amount, totalCredit: amount, debitBalance: amount, creditBalance: amount,
    });
    vi.mocked(fetchJson).mockImplementation(async (url: string) => (String(url).includes('trial-balance')
      ? { report: { rows: [row(1, 'group', 700), row(11, 'general', 700)] } } : []));
    open();
    fireEvent.click(screen.getByText('اعمال تاریخ'));
    const total = () => document.querySelector('tfoot')?.textContent ?? '';
    await waitFor(() => expect(total()).toContain('۷۰۰'));
    const before = total();
    vi.mocked(fetchJson).mockImplementation(() => new Promise(() => undefined));
    fireEvent.click(screen.getByText('سطح ۱: گروه'));
    await waitFor(() => expect(vi.mocked(fetchJson).mock.calls.some(([url]) => String(url).includes('level=group'))).toBe(true));
    expect(total()).toBe(before);
    expect(heading().textContent).toContain('سطح گزارش:۴ سطح درختی جامع');
    vi.mocked(fetchJson).mockImplementation(() => Promise.resolve([]));
  });

  it('until the answer of another period comes, the report on screen keeps the period it was read for', async () => {
    const answers: Array<(value: unknown) => void> = [];
    vi.mocked(fetchJson).mockImplementation(() => new Promise(resolve => { answers.push(resolve); }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useOnDemandReport(TRIAL_BALANCE_REPORT), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    act(() => { void result.current.run({ level: 'all', startDate: '2026-03-21' }); });
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => { answers[0]({ report: { rows: [] } }); });
    await waitFor(() => expect(result.current.shownParams?.startDate).toBe('2026-03-21'));
    act(() => { void result.current.run({ level: 'all', startDate: '2026-04-21' }); });
    await waitFor(() => expect(answers).toHaveLength(2));
    expect(result.current.shownParams?.startDate).toBe('2026-03-21');
    await act(async () => { answers[1]({ report: { rows: [] } }); });
    await waitFor(() => expect(result.current.shownParams?.startDate).toBe('2026-04-21'));
    vi.mocked(fetchJson).mockImplementation(() => Promise.resolve([]));
  });

  it('a journal of several pages says which rows are on the paper', async () => {
    vi.mocked(fetchJson).mockImplementation(async (url: string) => (String(url).includes('journal-book')
      ? { report: { items: [], totalDebit: 0, totalCredit: 0, reportCurrency: 'IRR', vouchersCount: 0, isBalanced: true, total: 1000, page: 1, limit: 200 } } : []));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'دفتر روزنامه رسمی' }));
    await waitFor(() => expect(heading().textContent).toMatch(/ردیف‌ها:۱ تا ۲۰۰ از ۱[,٬]۰۰۰/));
    vi.mocked(fetchJson).mockImplementation(() => Promise.resolve([]));
  });

  it('the account card names the account its rows were read for, also after the picker was emptied', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'دفاتر کل و معین' }));
    const picker = screen.getByText('-- انتخاب حساب از لیست --').closest('select')!;
    fireEvent.change(picker, { target: { value: '11' } });
    await waitFor(() => expect(heading().textContent).toContain(`حساب:${codeInText('1101')} صندوق`));
    fireEvent.change(picker, { target: { value: '' } });
    expect(heading().textContent).toContain('صندوق');
    // while another card is read its export would answer for that account, under this one's name
    const print = () => screen.getByRole('button', { name: 'چاپ گزارش فعال' }) as HTMLButtonElement;
    await waitFor(() => expect(print().disabled).toBe(false));
    vi.mocked(fetchJson).mockImplementation(() => new Promise(() => undefined));
    fireEvent.change(picker, { target: { value: '12' } });
    await waitFor(() => expect(print().disabled).toBe(true));
    expect(heading().textContent).toContain('صندوق');
    vi.mocked(fetchJson).mockImplementation(() => Promise.resolve([]));
    expect(screen.getByRole('heading', { level: 4 }).textContent).toContain('صندوق');
  });

  it('the ratios name their currency and no unit, since each amount carries its own', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /نسبت‌ها/ }));
    expect(heading().textContent).toContain('ارز:همه ارزها');
    expect(heading().textContent).not.toContain('مبلغ‌ها');
  });

  it('every other report of the page has a heading of its own', () => {
    open();
    for (const [button, title] of [['دفتر روزنامه رسمی', 'دفتر روزنامه'], ['صورت سود و زیان', 'صورت سود و زیان'], ['ترازنامه اساسی', 'ترازنامه'], ['دفاتر کل و معین', 'دفتر حساب']]) {
      fireEvent.click(screen.getByRole('button', { name: button }));
      expect(heading().querySelector('h1')?.textContent).toBe(title);
    }
  });

  it('the page rules turn the paper, number the pages in Persian digits and print the total row once', () => {
    const css = readFileSync('src/index.css', 'utf8');
    expect(css).toMatch(/@page report-wide \{\s*size: A4 landscape;/);
    expect(css).toMatch(/@page report \{\s*size: A4 portrait;/);
    expect(css.match(/counter\(page, persian\) ' از ' counter\(pages, persian\)/g)).toHaveLength(2);
    expect(css).toMatch(/tfoot \{\s*display: table-row-group;/);
  });

  it('the heading and the buttons of the accounting page are not printed', () => {
    expect(readFileSync('src/pages/AccountingPage.tsx', 'utf8')).toContain('<PageHeader');
    const header = readFileSync('src/components/common/PageHeader.tsx', 'utf8');
    expect(header).toMatch(/<header className="no-print print:hidden /);
  });
});
