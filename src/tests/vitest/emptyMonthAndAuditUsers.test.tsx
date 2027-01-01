/**
 * v12 evaluation, piece 3ج: the work-log table says its month is empty and offers «همهٔ ماه‌ها» (the cards above it hold
 * the numbers of every month), and the audit log page counts live accounts, not every name a row holds, and never calls a
 * missing or a program's user-agent a computer.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../utils', async () => ({
  ...await vi.importActual<typeof import('../../utils')>('../../utils'),
  getTodayJalaliDate: () => '1405/07/15',
}));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ userPermissions: { isAdmin: true, permissions: [] } }), useViewerIdentity: () => null }));
vi.mock('../../hooks/usePieceworkPermissions', () => ({
  usePieceworkPermissions: () => ({ canManageTasks: true, canLog: true, canIssuePayroll: true, canPay: true }),
}));

import { PieceworkPayrollPage } from '../../pages/PieceworkPayrollPage';
import { PieceworkLogsEmpty } from '../../components/piecework/PieceworkLogsEmpty';
import ActivityLogsPage from '../../pages/ActivityLogsPage';
import { SearchProvider } from '../../SearchContext';
import { parseUserAgent } from '../../utils/userAgentParser';
import { formatPersianNumber } from '../../utils';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
});

const renderWithClient = (page: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><SearchProvider>{page}</SearchProvider></MemoryRouter>
  </QueryClientProvider>,
);

describe('an empty month of the work-log table', () => {
  const OLD_LOG = { id: 1, personnelId: 7, personnelName: 'پرسنل آزمون', taskId: 3, taskTitle: 'برش', date: '2026-08-01', quantity: 2, unitRate: 1000, totalAmount: 2000, status: 'pending' };

  it('says this month is empty and shows the other months with one press', async () => {
    fetchJson.mockImplementation(async (url: string) => {
      if (url.startsWith('/piecework/logs/summary')) return { totalAmount: 2000, pendingAmount: 2000, logCount: 1, projects: [] };
      if (url.startsWith('/piecework/logs')) {
        return url.includes('startDate') ? { data: [], total: 0, page: 1, limit: 100, totalAmount: 0 } : { data: [OLD_LOG], total: 1, page: 1, limit: 100, totalAmount: 2000 };
      }
      return [];
    });
    renderWithClient(<PieceworkPayrollPage />);
    await screen.findByText('در مهر ۱۴۰۵ کارکردی ثبت نشده است.');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'همهٔ ماه‌ها' })); });
    await screen.findByText('پرسنل آزمون');
    const last = fetchJson.mock.calls.map(call => String(call[0])).filter(url => url.startsWith('/piecework/logs?')).at(-1) ?? '';
    expect(last).not.toContain('startDate');
    expect(last).not.toContain('endDate');
  });

  it('names what is empty: a month, another period, the filters, or everything', () => {
    const textOf = (props: Partial<React.ComponentProps<typeof PieceworkLogsEmpty>>) => {
      const { container, unmount } = render(<PieceworkLogsEmpty startDate="" endDate="" narrowed={false} onShowAllMonths={() => undefined} {...props} />);
      const said = { text: container.querySelector('p')?.textContent, button: container.querySelector('button') !== null };
      unmount();
      return said;
    };
    expect(textOf({ startDate: '1405/07/01', endDate: '1405/07/30' })).toEqual({ text: 'در مهر ۱۴۰۵ کارکردی ثبت نشده است.', button: true });
    expect(textOf({ startDate: '1405/07/01', endDate: '1405/07/30', narrowed: true })).toEqual({ text: 'در مهر ۱۴۰۵ کارکردی با این شرط‌های جست‌وجو پیدا نشد.', button: true });
    expect(textOf({ startDate: '1405/07/02', endDate: '1405/07/30' })).toEqual({ text: 'در این بازهٔ تاریخ کارکردی ثبت نشده است.', button: true });
    expect(textOf({ endDate: '1405/07/30' })).toEqual({ text: 'در این بازهٔ تاریخ کارکردی ثبت نشده است.', button: true });
    expect(textOf({ narrowed: true })).toEqual({ text: 'هیچ کارکردی با این شرط‌های جست‌وجو پیدا نشد.', button: false });
    expect(textOf({})).toEqual({ text: 'هنوز کارکردی ثبت نشده است.', button: false });
  });
});

describe('devices and users of the audit log page', () => {
  const row = (id: number, details: Record<string, unknown>, ipAddress: string) => ({
    id, username: 'ali', userFullName: 'علی', action: 'UPDATE', entity: 'کالا', entityId: '1', description: `رویداد ${id}`,
    ipAddress, timestamp: '2026-10-06T10:00:00Z', details,
  });

  it('counts the live accounts and lists the other names apart', async () => {
    fetchJson.mockImplementation(async (url: string) => (url.startsWith('/activity-logs?')
      ? { data: [row(1, { userAgent: CHROME }, '10.0.0.1'), row(2, {}, '')], total: 2, totalPages: 1 }
      : { users: [{ username: 'ali', fullName: 'علی', account: 'ali' }, { username: 'علی', fullName: '', account: 'ali' }, { username: 'سیستم', fullName: '', account: '' }, { username: 'alli', fullName: '', account: '' }], actions: [], entities: [] }));
    renderWithClient(<ActivityLogsPage />);
    await screen.findByText('رویداد 1');
    const card = screen.getByText('کاربران دارای رویداد').parentElement as HTMLElement;
    await waitFor(() => expect(card.textContent).toContain(formatPersianNumber(1)));
    expect(within(screen.getByRole('group', { name: 'کاربران' })).getAllByRole('option')).toHaveLength(2);
    expect(within(screen.getByRole('group', { name: 'نام‌های بدون حساب فعال' })).getAllByRole('option')).toHaveLength(2);
    expect(screen.getByText('Chrome')).toBeTruthy();
    expect(screen.getAllByText('دستگاه ثبت نشده')).toHaveLength(1);
    // the browser alone is no «before and after»
    fireEvent.click(screen.getAllByRole('button', { name: /مشاهده جزئیات/ })[0]);
    expect(await screen.findByText('شناسه خام مرورگر:')).toBeTruthy();
    expect(screen.queryByText('داده خام رویداد')).toBeNull();
  });

  it('calls a program a program, never a computer', () => {
    expect(parseUserAgent(CHROME).deviceType).toBe('desktop');
    expect(parseUserAgent('node').deviceType).toBe('bot');
    expect(parseUserAgent('WordPress/6.6; https://mobile.shop.example').deviceType).toBe('bot');
    expect(parseUserAgent('something else')).toMatchObject({ deviceType: 'unknown', browser: 'نامشخص' });
  });
});
