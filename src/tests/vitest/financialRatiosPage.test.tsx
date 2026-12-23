import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  getAuthToken: () => null,
  isAbortError: () => false,
}));
vi.mock('../../components/common/JalaliDateInput', () => ({
  JalaliDateInput: ({ value, onChange, placeholder }: { value: string; onChange: (iso: string) => void; placeholder?: string }) => (
    <input aria-label={placeholder} value={value} onChange={e => onChange(e.target.value)} />
  ),
}));

import { FinancialReportsTab } from '../../components/accounting/FinancialReportsTab';
import { FinancialRatiosView } from '../../components/accounting/reports/FinancialRatiosView';
import { financialRatiosOf, type FinancialRatiosReport, type RatioAmounts } from '../../lib/accounting/financialRatios';
import { READ_OK, REPORT_READS_OK } from './helpers/readStates';

afterEach(() => { cleanup(); fetchJson.mockReset(); });

const AMOUNTS: RatioAmounts = {
  totalCurrentAssets: 2_000, totalNonCurrentAssets: 500, totalCurrentLiabilities: 1_000, totalEquity: 1_500,
  totalRevenue: 900, totalCostOfSales: 300, grossProfit: 600, operatingProfit: 300, netProfit: 180,
  cashAndBankBalance: 401, chequesReceivableBalance: 152, receivablesBalance: 453, inventoryBalance: 604, quickAssets: 1_396,
};
const report = (amounts: Partial<RatioAmounts> = {}, extra: Partial<FinancialRatiosReport> = {}): FinancialRatiosReport => ({
  ...financialRatiosOf({ ...AMOUNTS, ...amounts }, 90), periodStart: '2026-03-21', periodEnd: '2026-06-18', currencyBalances: [], ...extra,
});
const NOTHING = Object.fromEntries(Object.keys(AMOUNTS).map(key => [key, 0])) as unknown as RatioAmounts;
const view = (data: FinancialRatiosReport) => render(<FinancialRatiosView read={READ_OK} ratiosData={data} onFetchFinancialRatios={() => {}} />);
const card = (label: string) => screen.getByText(label).closest('.rounded-2xl') as HTMLElement;

// v12: the page of the ratios shows what the server worked out, with the amounts and the days behind it
describe('the financial ratios page', () => {
  it('shows each amount behind the ratios in the currency of the report, and the days its income is of', () => {
    view(report({}, { currency: 'EUR' }));
    for (const [label, amount] of [['نقد و بانک', '۴۰۱'], ['چک‌های دریافتی', '۱۵۲'], ['مانده بدهکار مشتریان', '۴۵۳'], ['موجودی کالا', '۶۰۴'], ['سرمایه در گردش خالص', '۱٬۰۰۰']]) {
      expect(card(label).textContent, label).toContain(amount);
      expect(card(label).textContent, label).toContain('یورو');
    }
    expect(screen.getByText(/درآمد و هزینه از ۱۴۰۵\/۰۱\/۰۱ تا ۱۴۰۵\/۰۳\/۲۸/)).toBeTruthy();
    expect(card('دوره گردش کالا و انبار').textContent).toContain('۹۰ روز دوره');
  });

  it('shows a dash and no badge for a ratio without a value', () => {
    view(report({ totalRevenue: 0, totalCostOfSales: 0, netProfit: 0, grossProfit: 0, operatingProfit: 0 }));
    const margin = card('حاشیه سود خالص');
    expect(margin.textContent).toContain('—');
    for (const badge of ['عالی', 'مطلوب', 'هشدار', 'بحرانی']) expect(margin.textContent).not.toContain(badge);
    expect(screen.getByText('سودآوری').parentElement!.textContent).toBe('سودآوری—');
    expect(screen.queryByText('بحرانی')).toBeNull();
  });

  it('names each currency beside its own balances', () => {
    view(report({}, { currencyBalances: [
      { currency: 'IRR', cash: '5000', receivables: '700', payables: '200', net: '5500' },
      { currency: 'USD', cash: '30', receivables: '-4', payables: '0', net: '26' },
    ] }));
    const dollars = within(screen.getByTestId('currency-balances')).getByText('دلار').parentElement!;
    expect([...dollars.querySelectorAll('dd')].map(dd => dd.textContent)).toEqual([
      expect.stringMatching(/۳۰.*دلار/), expect.stringMatching(/۴.*دلار/), expect.stringMatching(/۰.*دلار/), expect.stringMatching(/۲۶.*دلار/),
    ]);
  });

  it('says why there is no score', () => {
    view(report(NOTHING, { periodStart: null }));
    expect(screen.getByText('جمع دارایی، بدهی، سرمایه و درآمد تا این تاریخ صفر است')).toBeTruthy();
    cleanup();
    view(report(NOTHING, { currency: 'GBP' }));
    expect(screen.getByText('جمع دارایی، بدهی، سرمایه و درآمد به پوند تا این تاریخ صفر است')).toBeTruthy();
  });

  it('the tab button, the date, the button and the closing vouchers switch ask again for the chosen currency', async () => {
    fetchJson.mockResolvedValue({ report: report({}, { currency: 'EUR' }) });
    const nothing = vi.fn(async () => {});
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>
      <FinancialReportsTab reads={REPORT_READS_OK} accounts={[]} trialBalance={null} incomeStatement={null} balanceSheet={null} ledgerReport={null} loading={false}
        onFetchTrialBalance={nothing} onFetchIncomeStatement={nothing} onFetchBalanceSheet={nothing} onFetchLedger={nothing} onLedgerPageChange={nothing} />
    </MemoryRouter></QueryClientProvider>);
    const asked = () => new URL(String(fetchJson.mock.calls.at(-1)?.[0] ?? '/'), 'http://erp').searchParams.toString();
    fireEvent.click(screen.getByText('نسبت‌ها و سلامت مالی'));
    fireEvent.click(await screen.findByRole('button', { name: 'یورو' }));
    await waitFor(() => expect(asked()).toBe('currency=EUR'));
    // another tab and back: the same currency is chosen, asked for and shown
    fireEvent.click(screen.getByText('ترازنامه اساسی'));
    fetchJson.mockClear();
    fireEvent.click(screen.getByText('نسبت‌ها و سلامت مالی'));
    await waitFor(() => expect(asked()).toBe('currency=EUR'));
    expect((await screen.findByRole('button', { name: 'یورو' })).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'همه ارزها' }).getAttribute('aria-pressed')).toBe('false');
    fetchJson.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'محاسبه مجدد' }));
    await waitFor(() => expect(asked()).toBe('currency=EUR'));
    fireEvent.click(screen.getByLabelText('همراه اسناد اختتامیه'));
    await waitFor(() => expect(asked()).toBe('currency=EUR&includeClosing=true'));
    fireEvent.change(screen.getByLabelText('امروز'), { target: { value: '2026-03-20' } });
    await waitFor(() => expect(asked()).toBe('asOfDate=2026-03-20&currency=EUR&includeClosing=true'));
  });
});
