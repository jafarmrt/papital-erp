import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Full review fixes, package 8: «کار امروز من» on the dashboard, and the filters its links bring to the lists
const answer = vi.fn<(url: string) => Promise<unknown>>();
vi.mock('../../api', async (original) => ({ ...(await original<typeof import('../../api')>()), fetchJson: (url: string) => answer(url) }));

const { MyWorkCard } = await import('../../components/dashboard/MyWorkCard');
const { MY_WORK_ROWS, mayHaveWork, myWorkGates } = await import('../../lib/dashboard/myWork');
const { pageAccessRule } = await import('../../lib/permissions/pageAccess');
const { chequeFiltersFromAddress, chequeListAddress, chequeMatchesStatusFilter, EMPTY_CHEQUE_FILTERS } = await import('../../lib/treasury/chequeList');
const { requisitionListAddress, requisitionStatusFromAddress } = await import('../../lib/procurement/procurementLists');

const show = (permissions: string[] = ['workflow.view', 'workflow.approve'], client = new QueryClient()) => render(
  <QueryClientProvider client={client}><MemoryRouter><MyWorkCard viewer={{ permissions }} /></MemoryRouter></QueryClientProvider>,
);
const query = (address: string) => new URLSearchParams(address.split('?')[1] ?? '');

beforeEach(() => { answer.mockReset(); });
afterEach(cleanup);

describe('my work card', () => {
  it('shows a number and a link for each row with work, and leaves out the empty ones', async () => {
    answer.mockResolvedValue({ rows: [
      { key: 'approvals', count: 42, path: '/approval-inbox' },
      { key: 'draft_vouchers', count: 0, path: '/accounting/vouchers?status=draft' },
      { key: 'due_cheques', count: null, path: '/accounting/cheques' },
    ] });
    show();
    const links = await screen.findAllByRole('link');
    expect(links.map(a => a.getAttribute('href'))).toEqual(['/approval-inbox', '/accounting/cheques']);
    expect(links[0].textContent).toContain('۴۲');
    expect(links[1].textContent).toContain('خوانده نشد');
    expect(answer).toHaveBeenCalledWith('/dashboard/my-work');
  });

  it('calls the maker\'s own drafts work to send, not approvals', async () => {
    const said = async (count: number, toSend?: number) => {
      cleanup();
      answer.mockResolvedValue({ rows: [{ key: 'approvals', count, path: '/approval-inbox', toSend }] });
      show();
      return (await screen.findByRole('link')).textContent;
    };
    expect(await said(2, 2)).toBe('۲ پیش‌نویس خودتان که باید ارسال شود');
    expect(await said(5, 2)).toBe('۵ مورد در کارتابل شما: ۳ تأیید و ۲ ارسال پیش‌نویس خودتان');
    expect(await said(5)).toBe('۵ مورد منتظر تأیید شما');
  });

  it('says that nothing waits, and is absent for a user whose role does none of these works', async () => {
    answer.mockResolvedValue({ rows: [{ key: 'approvals', count: 0, path: '/approval-inbox' }] });
    show();
    expect(await screen.findByText('کاری منتظر شما نیست.')).toBeTruthy();
    cleanup();
    answer.mockResolvedValue({ rows: [] });
    const { container } = show();
    await waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(container.textContent).toBe('');
  });

  it('asks nothing for a user who only reads lists, and holds its place while the numbers come', async () => {
    const { container } = show(['workflow.view', 'warehouse.view', 'procurement.view']);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(answer).not.toHaveBeenCalled();
    expect(container.textContent).toBe('');
    cleanup();
    answer.mockReturnValue(new Promise(() => undefined));
    show();
    expect(screen.getByRole('heading', { name: 'کار امروز من' })).toBeTruthy();
  });

  it('keeps the rows under the message when a refresh fails', async () => {
    const client = new QueryClient();
    answer.mockResolvedValueOnce({ rows: [{ key: 'approvals', count: 2, path: '/approval-inbox' }] }).mockRejectedValue(new Error('offline'));
    show(undefined, client);
    await screen.findByRole('link');
    await client.refetchQueries();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('link').textContent).toContain('۲');
  });

  it('offers another try when the answer did not come', async () => {
    answer.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ rows: [{ key: 'workshop_tasks', count: 3, path: '/workshop' }] });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'تلاش دوباره' }));
    expect((await screen.findByRole('link')).getAttribute('href')).toBe('/workshop');
  });
});

describe('my work rows and the lists behind them', () => {
  it('every row asks for a key that does the work and for the keys of its page', () => {
    for (const row of MY_WORK_ROWS) {
      const gate = pageAccessRule(row.page)?.gate;
      expect(typeof gate).toBe('object');
      expect(myWorkGates(row)).toHaveLength('alsoWith' in row ? 3 : 2);
    }
    expect(mayHaveWork({ permissions: ['procurement.approve'] })).toBe(false);
    expect(mayHaveWork({ permissions: ['procurement.approve', 'procurement.view'] })).toBe(true);
    expect(mayHaveWork({ permissions: [], role: 'admin' })).toBe(true);
    expect(mayHaveWork(null)).toBe(false);
  });

  it('the cheque list reads its filters back from the address and drops what it does not know', () => {
    const filters = { status: 'open', dueFrom: '', dueTo: '2026-12-30' };
    expect(chequeFiltersFromAddress(query(chequeListAddress(filters)))).toEqual(filters);
    expect(chequeListAddress({})).toBe('/accounting/cheques');
    expect(chequeFiltersFromAddress(new URLSearchParams('status=other&dueTo=never'))).toEqual(EMPTY_CHEQUE_FILTERS);
    expect(['received', 'in_treasury', 'in_safe', 'in_collection', 'passed', 'bounced', 'returned', 'spent'].filter(s => chequeMatchesStatusFilter(s, 'open')))
      .toEqual(['received', 'in_treasury', 'in_safe', 'in_collection']);
    expect(chequeMatchesStatusFilter('passed', 'passed')).toBe(true);
    expect(chequeMatchesStatusFilter('bounced', 'all')).toBe(true);
  });

  it('the procurement desk opens with the status of the address', () => {
    expect(requisitionStatusFromAddress(query(requisitionListAddress('open')))).toBe('open');
    expect(requisitionListAddress('all')).toBe('/procurement');
    expect(requisitionStatusFromAddress(new URLSearchParams('status=under_review'))).toBe('all');
  });
});
