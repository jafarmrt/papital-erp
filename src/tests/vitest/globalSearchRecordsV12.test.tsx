import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import GlobalHeaderSearch from '../../components/GlobalHeaderSearch';
import { SearchProvider, useSearch } from '../../SearchContext';
import { parseGlobalSearch, parseSearchAmount } from '../../lib/search/globalSearchQuery';
import { readGlobalSearchResult } from '../../lib/search/globalSearchResult';
import { globalSearchTarget } from '../../lib/search/globalSearchTarget';
import { treasuryFiltersFromAddress } from '../../lib/treasury/treasuryAddress';

// v12: the global search reads «فاکتور ۱۱۰» and amounts, and each new kind of result opens its own record

const answer = {
  items: [], customers: [], documents: [{ id: 9, ref_number: '110', buyer_name: 'خریدار نمونه', type: 'invoice', date: '2026-05-10' }], projects: [],
  personnel: [{ id: 5, fullName: 'مهرناز علی زاده', personnelCode: 'PX-71', jobTitle: 'ملیله‌کار', employmentStatus: 'فعال' }],
  vouchers: [{ id: 3, voucherNumber: 7110, date: '2026-05-10', description: 'اجارهٔ کارگاه', amount: 912.345, currency: 'EUR' }],
  treasury: [{ id: 4, transactionNumber: 'REC-9417', type: 'receipt', date: '2026-05-11', partyName: 'بوتیک نمونه', amount: 27655300, currency: 'IRR', status: 'completed' }],
  payslips: [{ id: 6, payrollNumber: 'PAY-5533', personnelName: 'مهرناز علی زاده', title: 'فیش اردیبهشت', netPayable: 63418200 }],
  bankAccounts: [{ id: 8, title: 'جاری فروشگاه', type: 'bank', bankName: 'بانک آزمایشی', accountNumber: '0100-77-1' }],
  failedSections: ['items'],
};
vi.mock('../../api', () => ({
  fetchJson: (url: string) => Promise.resolve(url.startsWith('/global-search') ? answer : []),
  isAbortError: () => false,
}));

afterEach(cleanup);

function Probe() {
  const location = useLocation();
  return <output data-testid="probe">{`${location.pathname}${location.search}|${useSearch().searchQuery}`}</output>;
}

async function openHit(text: string | RegExp): Promise<string> {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SearchProvider>
        <MemoryRouter initialEntries={['/']}><GlobalHeaderSearch /><Probe /></MemoryRouter>
      </SearchProvider>
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByPlaceholderText(/جست‌وجوی سراسری/), { target: { value: 'نمونه' } });
  fireEvent.click(await screen.findByText(text));
  await waitFor(() => expect(screen.getByTestId('probe').textContent).not.toMatch(/^\/\|/));
  return screen.getByTestId('probe').textContent ?? '';
}

describe('global search text (v12)', () => {
  it('reads a leading kind of record and the number after it, and keeps the whole text', () => {
    const invoice = parseGlobalSearch('فاکتور ۱۱۰', 'IRR');
    expect(invoice.documents.texts).toEqual(['110', 'فاکتور 110']);
    expect(invoice.vouchers.texts).toEqual(['فاکتور 110']);
    expect(invoice.vouchers.amount).toBeNull();
    expect(parseGlobalSearch('پیش‌فاکتور شمارهٔ ۱۲', 'IRR').documents.texts[0]).toBe('12');
    expect(parseGlobalSearch('فاکتور۱۱۰', 'IRR').documents.texts[0]).toBe('110');
    expect(parseGlobalSearch('فیش: 5533', 'IRR').payslips.texts[0]).toBe('5533');
    expect(parseGlobalSearch('شماره ۷', 'IRR').treasury.texts[0]).toBe('7');
    // a word that only begins like a kind, and a kind alone, are plain text
    expect(parseGlobalSearch('حسابداری', 'IRR').bankAccounts.texts).toEqual(['حسابداری']);
    expect(parseGlobalSearch('فاکتور', 'IRR').documents.texts).toEqual(['فاکتور']);
  });

  it('reads an amount in the shown unit, or in the one it names', () => {
    expect(parseSearchAmount('۱٬۲۵۰٬۰۰۰', 'IRR')).toEqual({ rial: '1250000', foreign: '1250000', currency: null });
    expect(parseSearchAmount('125,000', 'TOMAN')).toEqual({ rial: '1250000', foreign: '125000', currency: null });
    expect(parseSearchAmount('مبلغ ۱۲۵۰۰۰۰ ریال', 'TOMAN')).toEqual({ rial: '1250000', foreign: null, currency: null });
    expect(parseSearchAmount('۱۲٫۳۴۵ یورو', 'IRR')).toEqual({ rial: null, foreign: '12.345', currency: 'EUR' });
    for (const text of ['0912 741', '09127412032', '12,5', '0', '-5', '110-2', 'علی', '123456789012345678']) {
      expect(parseSearchAmount(text, 'IRR'), text).toBeNull();
    }
  });
});

describe('global search results (v12)', () => {
  it('opens each new kind of result on its own record', async () => {
    expect(await openHit(/^سند شمارهٔ/)).toBe('/accounting/vouchers?search=7110&startDate=2026-05-10&endDate=2026-05-10|');
    cleanup();
    expect(await openHit('دریافت از بوتیک نمونه')).toBe('/accounting/treasury?search=REC-9417|');
    cleanup();
    expect(await openHit('جاری فروشگاه')).toBe('/accounting/treasury?account=8|');
    cleanup();
    expect(await openHit('مهرناز علی زاده')).toBe('/personnel|مهرناز علی زاده');
    cleanup();
    expect(globalSearchTarget({ kind: 'payslip', id: 6 })).toEqual({ path: '/piecework?payslip=6', search: '' });
  });

  it('names the failed section and shows a foreign total unrounded', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}><SearchProvider><MemoryRouter><GlobalHeaderSearch /></MemoryRouter></SearchProvider></QueryClientProvider>,
    );
    fireEvent.change(screen.getByPlaceholderText(/جست‌وجوی سراسری/), { target: { value: 'نمونه' } });
    expect((await screen.findByRole('alert')).textContent).toContain('کالاها و مواد اولیه');
    expect(screen.getByText(/۹۱۲٫۳۴۵/)).toBeTruthy();
    expect(screen.getByText(/فاکتور فروش شمارهٔ ۱۱۰/)).toBeTruthy();
  });

  it('reads an answer without the new sections, and only known filters of a treasury address', () => {
    expect(readGlobalSearchResult({ items: [{ id: 1 }], failedSections: ['other', 'documents'] })).toMatchObject({ vouchers: [], failedSections: ['documents'] });
    expect(treasuryFiltersFromAddress(new URLSearchParams('search=REC-1&account=8'))).toEqual({ search: 'REC-1', account: '8' });
    expect(treasuryFiltersFromAddress(new URLSearchParams('account=8x'))).toEqual({ search: '', account: 'all' });
  });
});
