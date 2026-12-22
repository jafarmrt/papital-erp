import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  getAuthToken: () => null,
  isAbortError: () => false,
}));
const held = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock('../../contexts/AuthContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../../contexts/AuthContext')>()),
  useHasPermission: (permission: string) => held.permissions.includes(permission),
}));

import { AccountingDashboard } from '../../components/accounting/AccountingDashboard';
import { FinancialReportsTab } from '../../components/accounting/FinancialReportsTab';
import { JournalVouchersTab } from '../../components/accounting/JournalVouchersTab';
import { UncountedDraftsNotice } from '../../components/accounting/reports/UncountedDraftsNotice';
import { reportWithDrafts } from '../../hooks/accounting/useOnDemandReport';
import type { UncountedDrafts } from '../../lib/accounting/uncountedDrafts';
import { draftVouchersAddress, voucherFiltersFromAddress } from '../../lib/accounting/voucherList';
import type { FinancialSummaryStats, TrialBalanceReport } from '../../types';

afterEach(() => { cleanup(); fetchJson.mockReset(); held.permissions = []; });

const drafts = (extra: Partial<UncountedDrafts> = {}): UncountedDrafts => ({ count: 7, amount: '9000000', currency: 'IRR', startDate: '', endDate: '', ...extra });

function show(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
}
const notice = () => screen.queryByTestId('uncounted-drafts');

describe('the notice of the drafts a report leaves out', () => {
  it('says how many, of which days, how much and what does not hold them', () => {
    show(<UncountedDraftsNotice drafts={drafts({ startDate: '2026-03-21', endDate: '2026-04-20' })} missingFrom="در این گزارش" />);
    const said = notice()!.textContent!;
    expect(said).toContain('۷ سند پیش‌نویس از ۱۴۰۵/۰۱/۰۱ تا ۱۴۰۵/۰۱/۳۱ به مبلغ');
    expect(said).toMatch(/[۰-۹]٬[۰-۹]/);
    expect(said).toContain('هنوز تأیید نشده و در این گزارش نیامده است.');
  });

  it('is not there without a draft or without a report', () => {
    show(<><UncountedDraftsNotice drafts={drafts({ count: 0, amount: '0' })} missingFrom="در این گزارش" /><UncountedDraftsNotice drafts={undefined} missingFrom="در این گزارش" /></>);
    expect(notice()).toBeNull();
  });

  it('opens the list of the same drafts for the holder of the voucher page key only', () => {
    show(<UncountedDraftsNotice drafts={drafts({ endDate: '2026-04-20' })} missingFrom="در این گزارش" />);
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();
    held.permissions = ['accounting.vouchers'];
    show(<UncountedDraftsNotice drafts={drafts({ endDate: '2026-04-20' })} missingFrom="در این گزارش" />);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/accounting/vouchers?status=draft&endDate=2026-04-20');
  });
});

describe('the address of the voucher list', () => {
  it('carries the filters of the notice there and back', () => {
    const address = new URL(draftVouchersAddress({ startDate: '2026-03-21', endDate: '2026-04-20' }), 'http://erp');
    expect(voucherFiltersFromAddress(address.searchParams)).toEqual({ status: 'draft', voucherType: 'all', search: '', startDate: '2026-03-21', endDate: '2026-04-20' });
  });

  it('a value the list does not know opens it without that filter', () => {
    expect(voucherFiltersFromAddress(new URLSearchParams('status=paid&voucherType=x&startDate=1405/01/01&endDate=soon')))
      .toEqual({ status: 'all', voucherType: 'all', search: '', startDate: '', endDate: '' });
  });

  it('the list opens with those filters and asks the server for them', async () => {
    fetchJson.mockResolvedValue({ data: [], total: 0, page: 1, limit: 20, statusCounts: { draft: 0, approved: 0, permanent: 0 } });
    const noop = () => undefined;
    show(<JournalVouchersTab
      initialFilters={voucherFiltersFromAddress(new URLSearchParams('status=draft&endDate=2026-04-20'))}
      onRefresh={noop} onOpenNewVoucher={noop} onEditVoucher={noop} onDeleteVoucher={() => Promise.resolve()} onPrintVoucher={noop}
    />);
    await waitFor(() => expect(fetchJson.mock.calls.some(c => String(c[0]).startsWith('/accounting/vouchers?'))).toBe(true));
    const [url] = fetchJson.mock.calls.find(c => String(c[0]).startsWith('/accounting/vouchers?'))!;
    expect(Object.fromEntries(new URL(String(url), 'http://erp').searchParams)).toEqual({ status: 'draft', endDate: '2026-04-20', page: '1', limit: '20' });
  });
});

describe('every report shows its own drafts', () => {
  it('the answer of the server becomes the report with its drafts', () => {
    expect(reportWithDrafts<TrialBalanceReport>({ report: [{ code: '10' }], 0: { code: '10' }, drafts: drafts() })).toEqual({ rows: [{ code: '10' }], drafts: drafts() });
    expect(reportWithDrafts({ report: { netProfit: 5 }, netProfit: 5, drafts: drafts() })).toEqual({ netProfit: 5, drafts: drafts() });
    expect(reportWithDrafts(null)).toBeNull();
  });

  it('the open tab of the reports page shows the drafts of its report, and the account card none', async () => {
    fetchJson.mockResolvedValue({ report: null, drafts: undefined });
    const props = {
      onFetchTrialBalance: vi.fn(async () => {}), onFetchIncomeStatement: vi.fn(async () => {}),
      onFetchBalanceSheet: vi.fn(async () => {}), onFetchLedger: vi.fn(async () => {}), onLedgerPageChange: vi.fn(async () => {}),
    };
    const rows = { revenues: [], costOfSales: [], operatingExpenses: [], currentAssets: [], nonCurrentAssets: [], currentLiabilities: [], equity: [] };
    show(<FinancialReportsTab
      accounts={[]} ledgerReport={null} loading={false} {...props}
      trialBalance={{ rows: [], drafts: drafts({ count: 1 }) }}
      incomeStatement={{ ...rows, drafts: drafts({ count: 2 }) } as never}
      balanceSheet={{ ...rows, drafts: drafts({ count: 3 }) } as never}
    />);
    expect(notice()!.textContent).toContain('۱ سند پیش‌نویس');
    fireEvent.click(screen.getByText('صورت سود و زیان'));
    expect(notice()!.textContent).toContain('۲ سند پیش‌نویس');
    fireEvent.click(screen.getByText('ترازنامه اساسی'));
    expect(notice()!.textContent).toContain('۳ سند پیش‌نویس');
    fireEvent.click(screen.getByText('دفاتر کل و معین'));
    expect(notice()).toBeNull();
  });

  it('the ratios tab shows the drafts of its own answer', async () => {
    fetchJson.mockResolvedValue({ report: { status: { liquidity: 'good', solvency: 'good', profitability: 'good', efficiency: 'good' } }, drafts: drafts({ count: 4 }) });
    const nothing = vi.fn(async () => {});
    show(<FinancialReportsTab accounts={[]} trialBalance={null} incomeStatement={null} balanceSheet={null} ledgerReport={null} loading={false}
      onFetchTrialBalance={nothing} onFetchIncomeStatement={nothing} onFetchBalanceSheet={nothing} onFetchLedger={nothing} onLedgerPageChange={nothing} />);
    expect(notice()).toBeNull();
    fireEvent.click(screen.getByText('نسبت‌ها و سلامت مالی'));
    await waitFor(() => expect(notice()?.textContent).toContain('۴ سند پیش‌نویس'));
  });

  it('the overview says which of its cards wait and how many of its vouchers are drafts', () => {
    const noop = () => undefined;
    show(<AccountingDashboard
      stats={{ totalVouchersCount: 12, drafts: drafts() } as FinancialSummaryStats} recentVouchers={[]} upcomingCheques={[]}
      onTabChange={noop} onOpenNewVoucher={noop} onOpenNewTreasury={noop} onOpenNewCheque={noop}
      canRecordVoucher canRecordTreasury canRecordCheque canOpenReports
    />);
    expect(notice()!.textContent).toContain('در مطالبات، بدهی‌ها، درآمد و سود این صفحه نیامده است.');
    expect(screen.getByText(/۱۲ سند مالی/).textContent).toContain('(۷ پیش‌نویس)');
  });
});
