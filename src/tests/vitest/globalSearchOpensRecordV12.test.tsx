import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  getAuthToken: () => null,
  isAbortError: () => false,
}));
vi.mock('../../contexts/AuthContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../../contexts/AuthContext')>()),
  useAuth: () => ({ user: { id: 1 }, userPermissions: { isAdmin: true, permissions: [] } }),
  useHasPermission: () => true,
}));

import GlobalHeaderSearch from '../../components/GlobalHeaderSearch';
import AccountingPage from '../../pages/AccountingPage';
import { PersonnelPage } from '../../pages/PersonnelPage';
import { PieceworkPayrollPage } from '../../pages/PieceworkPayrollPage';
import { SearchProvider, SearchRouteReset } from '../../SearchContext';

// v12: a hit of the global search shows its record on the real page, also when that page is open with other filters

const HITS = {
  personnel: [{ id: 5, fullName: 'مهرناز علی زاده', employmentStatus: 'فعال' }],
  vouchers: [{ id: 3, voucherNumber: 7110, date: '2026-05-10', description: 'اجاره', amount: 1000, currency: 'IRR' }],
  treasury: [{ id: 4, transactionNumber: 'REC-9417', type: 'receipt', date: '2026-05-11', partyName: 'بوتیک نمونه', amount: 1000, currency: 'IRR', status: 'completed' }],
  payslips: [{ id: 6, payrollNumber: 'PAY-5533', personnelName: 'مهرناز علی زاده', title: 'فیش', netPayable: 1000 }],
  bankAccounts: [{ id: 8, title: 'جاری فروشگاه', type: 'bank' }],
};
const PAGE = { data: [], total: 0, page: 1, limit: 20, totalPages: 1, statusCounts: { draft: 0, approved: 0, permanent: 0 }, stats: {} };

afterEach(() => { cleanup(); fetchJson.mockReset(); });

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

function open(at: string, page: ReactNode, path: string) {
  fetchJson.mockImplementation((url: string) => Promise.resolve(url.startsWith('/global-search') ? HITS : url.includes('page=') ? PAGE : []));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SearchProvider>
        <MemoryRouter initialEntries={[at]}>
          <SearchRouteReset />
          <GlobalHeaderSearch />
          <Address />
          <Routes><Route path={path} element={page} /><Route path="*" element={null} /></Routes>
        </MemoryRouter>
      </SearchProvider>
    </QueryClientProvider>,
  );
}
async function choose(title: string | RegExp) {
  const box = screen.getByPlaceholderText(/جست‌وجوی سراسری/);
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: `نمونه${fetchJson.mock.calls.length}` } });
  fireEvent.click(await screen.findByText(title));
}
/** the filters of the last page a list asked for */
const asked = (list: string): Record<string, string> => {
  const urls = fetchJson.mock.calls.map(call => String(call[0])).filter(url => url.startsWith(`${list}?`));
  return urls.length > 0 ? Object.fromEntries(new URL(urls[urls.length - 1], 'http://erp').searchParams) : {};
};
const accounting = <AccountingPage userPermissions={{ permissions: [], isAdmin: true }} />;

describe('a global search hit on its page (v12)', () => {
  it('opens the treasury list on the row or the account, again after its filter was cleared', async () => {
    open('/', accounting, '/accounting/:tab');
    await choose('دریافت از بوتیک نمونه');
    await waitFor(() => expect(asked('/accounting/treasury').q).toBe('REC-9417'));
    fireEvent.change(await screen.findByDisplayValue('REC-9417'), { target: { value: '' } });
    await waitFor(() => expect(asked('/accounting/treasury').q).toBeUndefined());
    await choose('دریافت از بوتیک نمونه');
    await waitFor(() => expect(asked('/accounting/treasury').q).toBe('REC-9417'));
    await choose('جاری فروشگاه');
    await waitFor(() => expect(Object.values(asked('/accounting/treasury'))).toContain('8'));
    expect(asked('/accounting/treasury').q).toBeUndefined();
  });

  it('opens the voucher list on the voucher and its day, again after its search was cleared', async () => {
    open('/', accounting, '/accounting/:tab');
    const wanted = { search: '7110', startDate: '2026-05-10', endDate: '2026-05-10' };
    await choose(/^سند شمارهٔ/);
    await waitFor(() => expect(asked('/accounting/vouchers')).toMatchObject(wanted));
    fireEvent.change(await screen.findByDisplayValue('7110'), { target: { value: '' } });
    await waitFor(() => expect(asked('/accounting/vouchers').search).toBeUndefined());
    await choose(/^سند شمارهٔ/);
    await waitFor(() => expect(asked('/accounting/vouchers')).toMatchObject(wanted));
  });

  it('opens the payslip itself and clears the address', async () => {
    open('/', <PieceworkPayrollPage />, '/piecework');
    await choose('مهرناز علی زاده • فیش');
    await waitFor(() => expect(fetchJson.mock.calls.map(call => String(call[0]))).toContain('/piecework/payrolls/6'));
    await waitFor(() => expect(screen.getByTestId('address').textContent).toBe('/piecework'));
  });

  it('opens the colleagues list on the person, also when a status that hides them was chosen', async () => {
    open('/personnel', <PersonnelPage />, '/personnel');
    fireEvent.click((await screen.findAllByRole('button', { name: /قطع همکاری/ }))[0]);
    await waitFor(() => expect(asked('/personnel').status).toBe('قطع همکاری'));
    await choose('مهرناز علی زاده');
    await waitFor(() => expect(asked('/personnel').search).toBe('مهرناز علی زاده'));
    expect(asked('/personnel').status ?? 'all').toBe('all');
  });
});
