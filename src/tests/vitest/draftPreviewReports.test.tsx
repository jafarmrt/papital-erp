import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  getAuthToken: () => null,
  isAbortError: () => false,
}));

import { AccountingDashboard } from '../../components/accounting/AccountingDashboard';
import { FinancialReportsTab } from '../../components/accounting/FinancialReportsTab';
import { AccountingAuditChecklistView } from '../../components/accounting/reports/AccountingAuditChecklistView';
import { ProjectReportView } from '../../components/accounting/reports/ProjectReportView';
import { UncountedDraftsNotice } from '../../components/accounting/reports/UncountedDraftsNotice';
import { TreasuryHealthBanner } from '../../components/accounting/treasury/TreasuryHealthBanner';
import { useTreasuryCalculations } from '../../components/accounting/treasury/useTreasuryCalculations';
import { useAccountingReports } from '../../hooks/useAccountingReports';
import type { UncountedDrafts } from '../../lib/accounting/uncountedDrafts';
import AccountingPage from '../../pages/AccountingPage';
import { buildUnnaturalBalanceHealthTest, type AccountBalances } from '../../services/accounting/unnaturalBalanceHealth';
import type { BankAccount, FinancialSummaryStats } from '../../types';
import { DASHBOARD_READS_OK, REPORT_READS_OK } from './helpers/readStates';

afterEach(() => { cleanup(); fetchJson.mockReset(); });

const drafts = (extra: Partial<UncountedDrafts> = {}): UncountedDrafts => ({ count: 7, amount: '9000000', currency: 'IRR', onlyCurrency: '', startDate: '', endDate: '', ...extra });
const BOX = 'با پیش‌نویس‌ها';
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const show = (ui: ReactNode, at = '/') => render(<QueryClientProvider client={client()}><MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter></QueryClientProvider>);
const lastUrl = () => String(fetchJson.mock.calls.at(-1)?.[0]);
const notice = () => screen.queryByTestId('uncounted-drafts')?.textContent ?? null;

type TabProps = ComponentProps<typeof FinancialReportsTab>;
function reportsTab(extra: Partial<TabProps> = {}) {
  const props = {
    onFetchTrialBalance: vi.fn(async () => {}), onFetchIncomeStatement: vi.fn(async () => {}),
    onFetchBalanceSheet: vi.fn(async () => {}), onFetchLedger: vi.fn(async () => {}), onLedgerPageChange: vi.fn(async () => {}),
  };
  show(<FinancialReportsTab reads={REPORT_READS_OK} accounts={[]} trialBalance={null} incomeStatement={null} balanceSheet={null} ledgerReport={null} loading={false} {...props} {...extra} />);
  return props;
}

describe('the box that counts the drafts', () => {
  it('one choice goes with every report of the page, beside the closing vouchers', async () => {
    fetchJson.mockResolvedValue({ report: null });
    const p = reportsTab();
    const box = () => screen.getByLabelText(BOX) as HTMLInputElement;
    expect(box().checked).toBe(false);
    fireEvent.click(box());
    const both = { includeClosing: false, includeDrafts: true };
    expect(p.onFetchTrialBalance).toHaveBeenLastCalledWith('all', undefined, undefined, both);
    fireEvent.click(screen.getByText('صورت سود و زیان'));
    expect(p.onFetchIncomeStatement).toHaveBeenLastCalledWith(undefined, undefined, both);
    fireEvent.click(screen.getByText('ترازنامه اساسی'));
    expect(p.onFetchBalanceSheet).toHaveBeenLastCalledWith(undefined, both);
    fireEvent.click(screen.getByLabelText('همراه اسناد اختتامیه'));
    expect(p.onFetchBalanceSheet).toHaveBeenLastCalledWith(undefined, { includeClosing: true, includeDrafts: true });
    fireEvent.click(screen.getByText('نسبت‌ها و سلامت مالی'));
    await waitFor(() => expect(lastUrl()).toBe('/accounting/reports/financial-ratios?includeClosing=true&includeDrafts=true'));
    fireEvent.click(screen.getByText('گزارش پروژه‌ها'));
    await waitFor(() => expect(lastUrl()).toBe('/accounting/reports/project-summary?includeDrafts=true'));
  });

  it('is not on the official journal book', () => {
    fetchJson.mockResolvedValue({ report: null });
    reportsTab();
    fireEvent.click(screen.getByText('دفتر روزنامه رسمی'));
    expect(screen.queryByLabelText(BOX)).toBeNull();
  });

  it('the account card follows the box: on its own tab, and when it changed on another report', () => {
    const askedLedger = { accountId: 5, startDate: '2026-03-21' };
    const p = reportsTab({ askedLedger });
    fireEvent.click(screen.getByText('دفاتر کل و معین'));
    expect(p.onFetchLedger).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(BOX));
    expect(p.onFetchLedger).toHaveBeenLastCalledWith(5, '2026-03-21', undefined, true);
    cleanup();
    const q = reportsTab({ askedLedger });
    fireEvent.click(screen.getByLabelText(BOX));
    expect(q.onFetchLedger).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('دفاتر کل و معین'));
    expect(q.onFetchLedger).toHaveBeenLastCalledWith(5, '2026-03-21', undefined, true);
    cleanup();
    // a preview is on its way while the card without drafts is still on screen: the box is off, so the card is asked for again
    const r = reportsTab({ askedLedger: { ...askedLedger, includeDrafts: true }, shownReports: { trial: null, income: null, balance: null, ledger: askedLedger } });
    fireEvent.click(screen.getByText('دفاتر کل و معین'));
    expect(r.onFetchLedger).toHaveBeenLastCalledWith(5, '2026-03-21', undefined, false);
  });

  it('the reports ask the server for it, an unticked box for nothing', async () => {
    fetchJson.mockResolvedValue({ report: null });
    const { result } = renderHook(() => useAccountingReports(), { wrapper: ({ children }) => <QueryClientProvider client={client()}>{children}</QueryClientProvider> });
    await result.current.fetchTrialBalance('group', undefined, undefined, { includeDrafts: true });
    expect(lastUrl()).toBe('/accounting/reports/trial-balance?level=group&includeDrafts=true');
    await result.current.fetchIncomeStatement(undefined, undefined, { includeClosing: false, includeDrafts: false });
    expect(lastUrl()).toBe('/accounting/reports/income-statement?');
    await result.current.fetchLedger(5, undefined, undefined, true);
    expect(lastUrl()).toBe('/accounting/reports/ledger?accountId=5&includeDrafts=true');
  });

  it('the card marks the rows of drafts and calls itself a preview', () => {
    const row = { voucherId: 1, voucherNumber: 12, date: '2026-04-01', description: 'waiting sale', accountName: '', accountCode: '', debit: 5, credit: 0, runningBalance: 5 };
    reportsTab({
      ledgerReport: { drafts: drafts({ count: 1, amount: '5', counted: true, rowsOf: 'account' }), items: [{ ...row, isDraft: true }, { ...row, voucherId: 2, description: 'approved sale' }], openingBalance: 0, totalDebit: 10, totalCredit: 0, finalBalance: 10, currency: 'IRR', total: 2, page: 1, limit: 200 },
    });
    fireEvent.click(screen.getByText('دفاتر کل و معین'));
    expect(screen.getByText('waiting sale', { exact: false }).textContent).toContain('پیش‌نویس');
    expect(screen.getByText('approved sale', { exact: false }).textContent).not.toContain('پیش‌نویس');
    expect(notice()).toContain('پیش‌نمایش: ۱ سند پیش‌نویس با ردیف این حساب به مبلغ');
    expect(notice()).toContain('در این دفتر شمرده شده است');
    expect(screen.getByTestId('report-print-header').textContent).toContain('پیش‌نمایش');
  });
});

describe('a page that holds drafts says that it is a preview', () => {
  it('in the notice and in the printed heading', () => {
    show(<UncountedDraftsNotice drafts={drafts({ counted: true })} missingFrom="در این گزارش" remark="نباید دیده شود" />);
    expect(notice()).toContain('پیش‌نمایش: ۷ سند پیش‌نویس به مبلغ');
    expect(notice()).toContain('هنوز تأیید نشده ولی در این گزارش شمرده شده است');
    expect(notice()).not.toContain('نیامده');
    cleanup();
    reportsTab({ trialBalance: { rows: [], drafts: drafts({ counted: true }) } });
    expect(screen.getByTestId('report-print-header').textContent).toContain('پیش‌نمایش:سندهای پیش‌نویس هم شمرده شده‌اند');
    cleanup();
    reportsTab({ trialBalance: { rows: [], drafts: drafts({ counted: true, count: 0 }) } });
    expect(notice()).toBeNull();
    expect(screen.getByTestId('report-print-header').textContent).not.toContain('پیش‌نمایش');
  });

  it('on the income and profit cards of the overview, whose box is there while a draft waits', () => {
    const noop = () => undefined;
    const onIncludeDraftsChange = vi.fn();
    const overview = (stats: Partial<FinancialSummaryStats>, includeDrafts = false) => show(<AccountingDashboard reads={DASHBOARD_READS_OK}
      stats={stats as FinancialSummaryStats} recentVouchers={[]} upcomingCheques={[]} onTabChange={noop} onOpenNewVoucher={noop} onOpenNewTreasury={noop} onOpenNewCheque={noop}
      canRecordVoucher canRecordTreasury canRecordCheque canOpenReports includeDrafts={includeDrafts} onIncludeDraftsChange={onIncludeDraftsChange} />);
    overview({ drafts: drafts() });
    expect(screen.getByText('سود خالص دوره')).toBeTruthy();
    fireEvent.click(screen.getByLabelText(BOX));
    expect(onIncludeDraftsChange).toHaveBeenCalledWith(true);
    cleanup();
    overview({ drafts: drafts({ counted: true }) }, true);
    expect(screen.getByText('سود خالص دوره (پیش‌نمایش)')).toBeTruthy();
    expect(screen.getByText('مجموع درآمدهای شناسایی شده (پیش‌نمایش)')).toBeTruthy();
    cleanup();
    overview({ drafts: drafts({ count: 0 }) });
    expect(screen.queryByLabelText(BOX)).toBeNull();
  });

  it('the overview of the page asks the server again with the drafts', async () => {
    fetchJson.mockImplementation((url: string) => Promise.resolve(url.startsWith('/accounting/summary') ? { stats: { drafts: drafts(url.includes('includeDrafts') ? { counted: true } : {}) } } : []));
    show(<AccountingPage userPermissions={{ permissions: [], isAdmin: true }} />, '/accounting/dashboard');
    fireEvent.click(await screen.findByLabelText(BOX));
    expect(await screen.findByText('سود خالص دوره (پیش‌نمایش)')).toBeTruthy();
    expect(fetchJson.mock.calls.map(c => c[0])).toContain('/accounting/summary?includeDrafts=true');
  });
});

describe('the project report', () => {
  const projectDrafts = (extra: Partial<UncountedDrafts> = {}) => drafts({ count: 2, rowsOf: 'project', ...extra });
  it('names its drafts, also when nothing else is there', async () => {
    fetchJson.mockResolvedValue({ data: [], drafts: projectDrafts() });
    show(<ProjectReportView />);
    await waitFor(() => expect(notice()).toContain('۲ سند پیش‌نویس با ردیف پروژه به مبلغ'));
    expect(screen.getByText(/هنوز سند تأییدشده‌ای با ردیف پروژه نیست/)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();
    fetchJson.mockResolvedValue({ data: [], drafts: projectDrafts({ count: 0 }) });
    show(<ProjectReportView />);
    expect(await screen.findByText(/هنوز ردیفی با تفصیلی پروژه/)).toBeTruthy();
    expect(notice()).toBeNull();
  });

  it('shows their rows as a preview, each marked', async () => {
    fetchJson.mockImplementation((url: string) => Promise.resolve(url.includes('project-detail')
      ? { detail: [{ voucherNumber: '12', voucherDate: '2026-04-01', debit: 5, credit: 0, runningBalance: 5, isDraft: true }] }
      : { data: [{ projectId: 3, projectCode: 'P', projectTitle: 'Frame', entriesCount: 1, totalDebit: 5, totalCredit: 0, balance: 5 }], drafts: projectDrafts({ counted: true }) }));
    show(<ProjectReportView includeDrafts />);
    fireEvent.click(await screen.findByRole('cell', { name: 'Frame' }));
    expect(await screen.findByText('پیش‌نویس')).toBeTruthy();
    expect(lastUrl()).toBe('/accounting/reports/project-detail?projectId=3&includeDrafts=true');
    expect(notice()).toContain('پیش‌نمایش:');
  });
});

describe('a choice that was left and taken again', () => {
  const stateful = () => {
    const server = { approved: 1 };
    fetchJson.mockImplementation((url: string) => Promise.resolve(url.startsWith('/accounting/summary')
      ? { stats: { totalVouchersCount: server.approved, drafts: drafts(url.includes('includeDrafts') ? { counted: true } : {}) } }
      : url.includes('project-summary')
        ? { data: url.includes('includeDrafts') ? [{ projectId: 3, projectCode: 'P', projectTitle: 'Frame', entriesCount: 1, totalDebit: 5, totalCredit: 0, balance: 5 }] : [], drafts: drafts({ count: server.approved, rowsOf: 'project' }) }
        : url.includes('project-detail') ? { detail: [] } : []));
    return server;
  };

  it('is read again on the overview, not shown as it was', async () => {
    const server = stateful();
    show(<AccountingPage userPermissions={{ permissions: [], isAdmin: true }} />, '/accounting/dashboard');
    await screen.findByText(/^۱ سند مالی/);
    fireEvent.click(screen.getByLabelText(BOX));
    await screen.findByText('سود خالص دوره (پیش‌نمایش)');
    server.approved = 2;
    fireEvent.click(screen.getByLabelText(BOX));
    expect(await screen.findByText(/^۲ سند مالی/)).toBeTruthy();
  });

  it('is read again on the project report, and a project of drafts only closes with it', async () => {
    const server = stateful();
    const cache = client();
    const page = (includeDrafts: boolean) => <QueryClientProvider client={cache}><MemoryRouter><ProjectReportView includeDrafts={includeDrafts} /></MemoryRouter></QueryClientProvider>;
    const { rerender } = render(page(false));
    await waitFor(() => expect(notice()).toContain('۱ سند پیش‌نویس'));
    rerender(page(true));
    fireEvent.click(await screen.findByRole('cell', { name: 'Frame' }));
    expect(screen.getByText(/ریز گردش پروژه/)).toBeTruthy();
    server.approved = 2;
    rerender(page(false));
    await waitFor(() => expect(notice()).toContain('۲ سند پیش‌نویس'));
    expect(screen.queryByText(/ریز گردش پروژه/)).toBeNull();
  });
});

describe('the treasury banner and a difference that only waits for a voucher (red number)', () => {
  const account = (id: number, syncStatus: string, discrepancy: number, currency = 'IRR') =>
    ({ id, title: `Bank ${id}`, currency, ledgerBalance: 0, treasuryBalance: discrepancy, discrepancy, syncStatus } as unknown as BankAccount);
  const banner = (accounts: BankAccount[]) => {
    const { result } = renderHook(() => useTreasuryCalculations({ bankAccounts: accounts }));
    const { safeBankAccounts, summary } = result.current;
    expect(safeBankAccounts).toHaveLength(accounts.length);
    show(<TreasuryHealthBanner {...summary} appCurrency="IRR" />);
    return { red: screen.queryByTestId('treasury-discrepancy-totals')?.textContent, waiting: screen.queryByTestId('treasury-waiting-totals')?.textContent };
  };

  it('has no red number while every difference waits', () => {
    expect(banner([account(1, 'pending_approval', 300), account(2, 'synced', 0)])).toEqual({ red: undefined, waiting: '۳۰۰ ریال' });
  });

  it('counts only the real differences in the red number', () => {
    expect(banner([account(1, 'pending_approval', 300), account(2, 'discrepant', 50), account(3, 'pending_approval', 7, 'USD')]))
      .toEqual({ red: '۵۰ ریال', waiting: '۳۰۰ ریال۷ دلار' });
    expect(screen.getByText(/۲ حساب دیگر فقط در انتظار تأیید سند است/).textContent).toContain('هنوز پیش‌نویس است');
  });
});

describe('the health check of the balances', () => {
  const balance = (id: number, nature: string, approved: [number, number], withDrafts: [number, number], code = `20${id}`): AccountBalances => ({
    id, code, name: `account ${id}`, nature,
    approved: { debit: String(approved[0]), credit: String(approved[1]) }, withDrafts: { debit: String(withDrafts[0]), credit: String(withDrafts[1]) },
  });
  const judge = (balances: AccountBalances[], draftVouchers = 0, totalVouchers = 10) =>
    buildUnnaturalBalanceHealthTest(balances, { totalAccounts: 5, totalVouchers, draftVouchers });

  it('passes a clean ledger, and says that the drafts were looked at too', () => {
    expect(judge([balance(1, 'debit', [900, 0], [900, 0])])).toMatchObject({ status: 'healthy', scoreImpact: 0, count: 0 });
    expect(judge([balance(1, 'debit', [900, 0], [900, 0])]).message).not.toContain('پیش‌نویس');
    expect(judge([balance(1, 'debit', [900, 0], [900, 0])], 4).message).toContain('با احتساب پیش‌نویس‌ها');
  });

  it('never passes a ledger of drafts as an approved one', () => {
    const test = judge([balance(1, 'debit', [0, 0], [900, 0])], 10);
    expect(test.message).toContain('هنوز هیچ سندی تأیید نشده است؛ این آزمون ۱۰ سند پیش‌نویس را سنجید.');
    expect(judge([], 0, 0).message).toBe('هنوز سند حسابداری ثبت نشده و چیزی برای سنجش نیست.');
  });

  it('takes points for the books only and lists what the drafts would do apart', () => {
    const test = judge([balance(1, 'debit', [0, 500], [900, 500]), balance(2, 'credit', [0, 0], [700, 0], '102'), balance(3, 'credit', [50, 0], [50, 0])], 4);
    expect(test).toMatchObject({ status: 'warning', scoreImpact: -5, count: 2, metrics: { unnaturalCount: 1, unnaturalWithDraftsCount: 1 } });
    expect(test.items!.map(i => i.id)).toEqual([1, 2]);
    expect(test.items![0].subtitle).toContain('با تأیید سندهای پیش‌نویس درست می‌شود');
    expect(test.items![1].subtitle).toContain('با احتساب سندهای پیش‌نویس');
    expect(judge([balance(1, 'debit', [0, 1_000], [0, 9_000])], 4).items![0].subtitle).toContain('(۱٬۰۰۰ ریال) | با احتساب سندهای پیش‌نویس: ۹٬۰۰۰ ریال');
    const many = Array.from({ length: 60 }, (_, i) => balance(i + 1, 'debit', [0, 500], [0, 500]));
    expect(judge([...many, balance(99, 'debit', [0, 0], [0, 700])], 4)).toMatchObject({ count: 61 });
    expect(judge([...many, balance(99, 'debit', [0, 0], [0, 700])], 4).items!.at(-1)!.id).toBe(99);
    expect(judge([balance(4, 'debit', [0, 0], [0, 700], '102')], 4)).toMatchObject({ status: 'warning', scoreImpact: 0 });
    expect(judge([balance(4, 'debit', [0, 700], [0, 700], '102')])).toMatchObject({ status: 'error', scoreImpact: -15 });
  });

  it('the page says how many of the vouchers are drafts', async () => {
    const report = (draftVouchers: number) => ({
      overallScore: 100, healthGrade: '', healthStatus: 'healthy', scannedAt: '', scannedAtJalali: '1405/07/24', scanDurationMs: 5, tests: [],
      scannedStats: { totalVouchers: 8, draftVouchers, totalVoucherItems: 0, totalAccounts: 0, totalDocuments: 0, totalCheques: 0, totalItems: 0 },
      summary: { healthyTestsCount: 0, warningTestsCount: 0, errorTestsCount: 0, totalIssuesCount: 0 },
    });
    fetchJson.mockResolvedValue(report(3));
    show(<AccountingAuditChecklistView />);
    expect(await screen.findByText('۳ سند از این‌ها پیش‌نویس است')).toBeTruthy();
    cleanup();
    fetchJson.mockResolvedValue(report(8));
    show(<AccountingAuditChecklistView />);
    expect(await screen.findByText('همه پیش‌نویس‌اند و هنوز هیچ سندی تأیید نشده است')).toBeTruthy();
  });
});
