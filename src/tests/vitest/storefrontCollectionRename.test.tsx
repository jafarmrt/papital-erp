import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import type { CollectionRenamePlan, CollectionRenameResult } from '../../lib/storefront/storefrontCollectionContracts';

/**
 * Collections in bulk, piece 12-2 (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12.3): a collection is renamed, or merged
 * into one in use, only after the screen has shown what will change and which pages the owner changes by hand; the
 * confirm button follows the name that was checked, and a name changed after the check needs a new check.
 */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...(args as [])), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});

const { CollectionRenamePanel } = await import('../../components/storefront/collections/CollectionRenamePanel');

const PLAN = (to: string, merging: boolean): CollectionRenamePlan => ({
  from: 'لوتوس', to, merging, products: 3, sales: [{ id: 1, title: 'حراج بهار' }], campaigns: [], groups: [{ id: 2, title: 'عمده' }],
  menus: ['footer'], words: merging ? 'keep-both' : 'move', pages: [{ id: 9, title: 'صفحهٔ لوتوس', kind: 'custom' }],
});
type Init = { method?: string; body?: string } | undefined;
const posts = () => (fetchJson.mock.calls as Array<[string, Init]>).filter(([, init]) => init?.method === 'POST').map(([url, init]) => [url, JSON.parse(String(init?.body))]);

function open() {
  fetchJson.mockImplementation(async (url: string, init?: Init) => {
    if (url.startsWith('/storefront/collections/rename-plan?')) {
      const to = new URLSearchParams(url.split('?')[1]).get('to') ?? '';
      return { data: PLAN(to, to === 'فیروزه') };
    }
    if (url === '/storefront/collections/rename' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { from: string; to: string };
      const result: CollectionRenameResult = {
        from: body.from, to: body.to, merged: body.to === 'فیروزه', products: 3, sales: 1, campaigns: 0, groups: 1, menus: ['footer'],
        wordsMoved: body.to !== 'فیروزه', wordsKeptApart: body.to === 'فیروزه', redirected: true, pages: PLAN(body.to, false).pages,
      };
      return { success: true, data: result };
    }
    throw new Error(`unexpected call ${init?.method ?? 'GET'} ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><CollectionRenamePanel name="لوتوس" names={['لوتوس', 'فیروزه']} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'تغییر نام یا یکی کردن با کالکشن دیگر' }));
}
const type = (value: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value } });

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  vi.mocked(toast.success).mockClear();
});

describe('renaming a collection on the collections screen of the site', () => {
  it('shows what will change and the pages left by hand before anything is sent, then renames', async () => {
    open();
    type('نیلوفر');
    fireEvent.click(screen.getByRole('button', { name: 'بررسی پیش از تغییر' }));
    const confirm = await screen.findByRole('button', { name: 'تغییر نام به «نیلوفر»' });
    expect(posts()).toEqual([]);
    expect(screen.getByText('۳ محصول نام «نیلوفر» را می‌گیرند.')).toBeTruthy();
    expect(screen.getByText('حراج: «حراج بهار»')).toBeTruthy();
    expect(screen.getByText('گروه خریداران: «عمده»')).toBeTruthy();
    expect(screen.getByText('متن و تصویر کالکشن با نام تازه می‌ماند.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('«صفحهٔ لوتوس»');

    fireEvent.click(confirm);
    expect(await screen.findByText('نام کالکشن «لوتوس» به «نیلوفر» تغییر کرد (۳ محصول).')).toBeTruthy();
    expect(posts()).toEqual([['/storefront/collections/rename', { from: 'لوتوس', to: 'نیلوفر' }]]);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toContain('«صفحهٔ لوتوس»');
  });

  it('says a name in use is a merge, and asks for a new check once the name changes', async () => {
    open();
    type('فیروزه');
    fireEvent.click(screen.getByRole('button', { name: 'بررسی پیش از تغییر' }));
    expect(await screen.findByRole('button', { name: 'یکی کردن با «فیروزه»' })).toBeTruthy();
    expect(screen.getByText('کالکشن «فیروزه» از پیش هست: دو کالکشن یکی می‌شوند.')).toBeTruthy();

    type('فیروزه ۲');
    expect(screen.queryByRole('button', { name: /یکی کردن با/ })).toBeNull();
    expect(posts()).toEqual([]);
  });

  it('points out a name that only looks like one in use', () => {
    open();
    type('فيروزه');
    expect(screen.getByText('«فيروزه» شبیه کالکشن موجود «فیروزه» است ولی یکی نیست؛ برای یکی کردن، همان «فیروزه» را بنویسید.')).toBeTruthy();
  });
});
