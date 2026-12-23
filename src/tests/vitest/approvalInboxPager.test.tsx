import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/** Full review, package 9: the inbox has pages, and the server filters it, so a task past the fiftieth can be reached and found. */

const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));

import { ApprovalInboxPage } from '../../pages/ApprovalInboxPage';

const LIST = '/workflow/tasks/my-tasks';
const task = (id: number) => ({
  id, instanceId: id, stateId: 1, assignedToUserId: 1, assignedToRole: null, delegatedToUserId: null, status: 'pending',
  title: `تأیید سند ${id}`, description: '', dueAt: '2099-01-01 00:00:00', completedAt: null, slaRemindedAt: null,
  createdAt: '2026-10-05 08:00:00', isOverdue: false, entityType: 'document', entityId: String(id), delegationInfo: null,
  instance: { id, workflowDefinitionId: 1, workflowVersion: 1, entityType: 'document', entityId: String(id), currentStateId: 1, currentStatus: 'pending', priority: 'medium', dueDate: null },
});

afterEach(cleanup);

let total = 51;
beforeEach(() => {
  total = 51;
  fetchJson.mockReset();
  fetchJson.mockImplementation(async (url: string) => {
    if (url.startsWith('/workflow/tasks/stats')) return { pendingCount: total, overdueCount: 0, delegatedCount: 0, completedCount: 0 };
    if (!url.startsWith(LIST)) return {};
    const query = new URL(url, 'http://x').searchParams;
    if (query.get('search') || query.get('entityType')) return { data: [], total: 0, page: 1, limit: 50 };
    const page = Number(query.get('page'));
    return { data: page === 1 ? [task(1)] : total > 50 ? [task(51)] : [], total, page, limit: 50 };
  });
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><ApprovalInboxPage /></MemoryRouter></QueryClientProvider>);
  return client;
}
const asked = () => fetchJson.mock.calls.map(c => String(c[0])).filter(url => url.startsWith(LIST)).map(url => new URL(url, 'http://x').searchParams);
const nextPage = () => fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));

describe('pages of the approval inbox', () => {
  it('the fifty-first task is on the second page', async () => {
    renderPage();
    await screen.findAllByText('تأیید سند 1');
    expect(screen.getByText(/از ۵۱ مورد/)).toBeTruthy();
    nextPage();
    expect(screen.queryByText(/از ۰ مورد/)).toBeNull();
    expect((await screen.findAllByText('تأیید سند 51')).length).toBeGreaterThan(0);
  });

  it('a search is sent to the server, starts on the first page, and says when nothing matches', async () => {
    renderPage();
    await screen.findAllByText('تأیید سند 1');
    nextPage();
    await screen.findAllByText('تأیید سند 51');
    fireEvent.change(screen.getByPlaceholderText(/جست‌وجو/), { target: { value: 'نیست' } });
    expect(await screen.findByText('کاری با این جست‌وجو یا این دسته پیدا نشد.')).toBeTruthy();
    const last = asked().at(-1)!;
    expect([last.get('search'), last.get('page')]).toEqual(['نیست', '1']);
  });

  it('a tab left on its second page opens again on the first', async () => {
    renderPage();
    await screen.findAllByText('تأیید سند 1');
    nextPage();
    await screen.findAllByText('تأیید سند 51');
    fireEvent.click(screen.getByText('کالا'));
    await screen.findByText('کاری با این جست‌وجو یا این دسته پیدا نشد.');
    fireEvent.click(screen.getByText('همه موجودیت‌ها'));
    expect((await screen.findAllByText('تأیید سند 1')).length).toBeGreaterThan(0);
    expect(screen.queryByText('تأیید سند 51')).toBeNull();
  });

  it('shows both of the user\'s actions on one record among the done ones', async () => {
    fetchJson.mockImplementation(async (url: string) => (url.startsWith(LIST)
      ? { data: [{ ...task(1), title: 'بررسی' }, { ...task(2), title: 'تأیید نهایی', instanceId: 1 }], total: 2, page: 1, limit: 50 } : {}));
    renderPage();
    expect((await screen.findAllByText('بررسی')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('تأیید نهایی').length).toBeGreaterThan(0);
  });

  it('when the last task of the last page is done, the page before it opens', async () => {
    const client = renderPage();
    await screen.findAllByText('تأیید سند 1');
    nextPage();
    await screen.findAllByText('تأیید سند 51');
    total = 50;
    await act(() => client.invalidateQueries({ queryKey: ['workflow'] }));
    await waitFor(() => expect(screen.getAllByText('تأیید سند 1').length).toBeGreaterThan(0));
    expect(screen.queryByText('تأیید سند 51')).toBeNull();
  });
});
