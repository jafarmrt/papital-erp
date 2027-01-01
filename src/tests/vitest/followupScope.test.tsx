import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// v12: whose follow-ups a number, a list and a text are about, on the dashboard and on the sales page
const granted = new Set<string>();
const asked: string[] = [];
const server = { mine: 0, everyone: 0, fail: '' };
const user = { id: 7, username: 'seller', fullName: 'Seller', role: 'sales' };

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user, userPermissions: { permissions: [...granted], isAdmin: false }, logout: () => undefined }),
  useHasPermission: (key: string) => granted.has(key),
  useHasAnyPermission: (keys: readonly string[]) => keys.some(key => granted.has(key)),
  useIsSystemAdmin: () => false,
}));
vi.mock('../../api', async (original) => ({
  ...(await original<typeof import('../../api')>()),
  fetchJson: vi.fn(async (url: string) => {
    asked.push(url);
    if (server.fail && url.includes(server.fail)) throw new Error('no answer');
    if (url.startsWith('/crm/stats')) return { openFollowupsCount: server.mine, pendingFollowupsCount: granted.has('crm.manage') ? server.everyone : server.mine, pendingFollowupsScope: granted.has('crm.manage') ? 'all' : 'mine' };
    if (url.startsWith('/crm/followups')) {
      const all = url.includes('scope=all');
      const count = all ? server.everyone : server.mine;
      const data = Array.from({ length: count }, (_, i) => ({ id: i + 1, title: `call ${i + 1}`, type: 'call', nextFollowUpDate: '2020-01-01', isFollowUpCompleted: 0, assignedTo: all ? 'Colleague' : 'Seller' }));
      return { data, total: count, dueCount: count, openCount: count, scope: all ? 'all' : 'mine', ...(granted.has('crm.manage') ? { everyoneDueCount: server.everyone } : {}) };
    }
    return url === '/dashboard/my-work' ? { rows: [] } : [];
  }),
}));
vi.mock('../../components/dashboard/PersonalBanner', () => ({ PersonalBanner: () => null }));
vi.mock('../../components/dashboard/CustomizableShortcuts', () => ({ CustomizableShortcuts: () => null }));

const { default: Dashboard } = await import('../../pages/Dashboard');
const { default: CRMPage } = await import('../../pages/CRMPage');

let address = '';
const Address = () => { const at = useLocation(); address = at.pathname + at.search; return null; };
const show = (page: ReactElement, at: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[at]}>{page}<Address /></MemoryRouter></QueryClientProvider>,
);
const followupReads = () => asked.filter(url => url.startsWith('/crm/followups'));

beforeEach(() => { granted.clear(); granted.add('crm.view'); asked.length = 0; Object.assign(server, { mine: 0, everyone: 0, fail: '' }); });
afterEach(cleanup);

describe('the follow-up card of the dashboard', () => {
  it('speaks of the reader\'s own follow-ups, and offers no colleague to who may not see them', async () => {
    show(<Dashboard />, '/');
    expect(await screen.findByText('خودتان پیگیری معوق یا برای امروز ندارید.')).toBeTruthy();
    expect(screen.queryByText(/به‌موقع انجام شده/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'همه همکاران' })).toBeNull();
  });

  it('names the due follow-ups of colleagues, and shows them with who has them', async () => {
    granted.add('crm.manage');
    Object.assign(server, { everyone: 3 });
    show(<Dashboard />, '/');
    expect(await screen.findByText(/همکارانتان ۳ پیگیری معوق یا برای امروز دارند/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'همه همکاران' }));
    expect(await screen.findAllByText('مسئول: Colleague')).toHaveLength(3);
    expect(screen.getByText('۳ نیازمند اقدام')).toBeTruthy();
    fireEvent.click(screen.getByText('مدیریت کامل در ارتباط با مشتری'));
    expect(address).toBe('/crm?tab=followups&due=due&scope=all');
  });

  it('names them also beside due ones of the reader, and on the tab of all open ones speaks of the reader', async () => {
    granted.add('crm.manage');
    Object.assign(server, { mine: 1, everyone: 5 });
    show(<Dashboard />, '/');
    expect(await screen.findByText('همکارانتان هم ۴ پیگیری معوق یا برای امروز دارند.')).toBeTruthy();
    cleanup();
    Object.assign(server, { mine: 0 });
    show(<Dashboard />, '/');
    fireEvent.click(await screen.findByRole('button', { name: /همه پیگیری‌ها/ }));
    expect(await screen.findByText('خودتان پیگیری بازی ندارید.')).toBeTruthy();
  });

  it('forgets the search of one scope in the other', async () => {
    granted.add('crm.manage');
    Object.assign(server, { mine: 1, everyone: 5 });
    show(<Dashboard />, '/');
    fireEvent.click(await screen.findByRole('button', { name: 'همه همکاران' }));
    fireEvent.change(await screen.findByPlaceholderText(/جست‌وجو در نام مشتری/), { target: { value: 'call 5' } });
    fireEvent.click(screen.getByRole('button', { name: 'خودم' }));
    expect(await screen.findByText('مسئول: Seller')).toBeTruthy();
  });

  it('keeps the way back to the reader\'s own when everyone\'s are not read', async () => {
    granted.add('crm.manage');
    Object.assign(server, { mine: 1, everyone: 5, fail: 'scope=all' });
    show(<Dashboard />, '/');
    fireEvent.click(await screen.findByRole('button', { name: 'همه همکاران' }));
    expect(await screen.findByText('پیگیری‌ها از سرور خوانده نشد')).toBeTruthy();
    expect(screen.queryByText(/خودتان مسئول آن‌هایید/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'خودم' }));
    expect(await screen.findByText('مسئول: Seller')).toBeTruthy();
  });

  it('says that nobody has one', async () => {
    granted.add('crm.manage');
    show(<Dashboard />, '/');
    fireEvent.click(await screen.findByRole('button', { name: 'همه همکاران' }));
    expect(await screen.findByText('هیچ همکاری پیگیری معوق یا برای امروز ندارد.')).toBeTruthy();
  });
});

describe('the follow-ups of the sales page', () => {
  it('opens on the reader\'s own due follow-ups from a link, once', async () => {
    Object.assign(server, { mine: 2, everyone: 9 });
    show(<CRMPage user={user} />, '/crm?tab=followups&due=due');
    expect(await screen.findByText('پیگیری‌های من (۲ مورد)')).toBeTruthy();
    expect(followupReads().every(url => url.includes('due=due') && !url.includes('scope=all'))).toBe(true);
    expect(address).toBe('/crm');
    // the tab itself opens on all open follow-ups again
    fireEvent.click(screen.getByText('گزارش قیف'));
    fireEvent.click(screen.getByRole('button', { name: 'پیگیری‌های من (۲)' }));
    await waitFor(() => expect(followupReads().at(-1)).not.toContain('due=due'));
  });

  it('opens on everyone\'s from a link of who may see them', async () => {
    granted.add('crm.manage');
    Object.assign(server, { mine: 2, everyone: 9 });
    show(<CRMPage user={user} />, '/crm?tab=followups&due=due&scope=all');
    expect(await screen.findByText('پیگیری‌های همه همکاران (۹ مورد)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'پیگیری‌های من (۲)' })).toBeTruthy();
    expect(screen.getByText('پیگیری امروز و معوق همه همکاران')).toBeTruthy();
  });

  it('names nobody on the card before the numbers are read', async () => {
    Object.assign(server, { fail: '/crm/stats' });
    show(<CRMPage user={user} />, '/crm');
    expect(await screen.findByText('پیگیری امروز و معوق')).toBeTruthy();
  });

  it('names the card after the reader who sees only their own', async () => {
    Object.assign(server, { mine: 2, everyone: 9 });
    show(<CRMPage user={user} />, '/crm');
    expect(await screen.findByText('پیگیری امروز و معوق شما')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('۲ کار')).toBeTruthy());
  });
});
