import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SaleRow, SalesView } from '../../lib/storefront/storefrontSaleContracts';

/**
 * v12 phase 11a (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.2): «حراج‌ها» in the ERP: the list says each sale's percent,
 * scope, days, buyers, where it stands today and on how many items of the site it falls; a new sale starts off; the
 * editor sends only the field of the chosen scope (the chosen items only for «کالاهای برگزیده») and an edit sends the
 * version it read. A holder of the view key alone sees no button that changes. Before this piece the ERP had no sale.
 */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...(args as [])), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});

const { SalesSection } = await import('../../components/storefront/sales/SalesSection');

const row = (over: Partial<SaleRow> = {}): SaleRow => ({
  id: 4, title: 'حراج یلدا', percent: 20, scope: 'items', itemIds: [7], category: '', collection: '', groupIds: [2],
  startsOn: '2026-12-01', endsOn: '2026-12-21', isActive: true, status: 'live', itemsOnSite: 1, version: 3,
  items: [{ itemId: 7, code: 'IR-12-ABC', name: 'گوشوارهٔ کاشی', onSite: true, removed: false }], ...over,
});
const VIEW: SalesView = {
  sales: [row(), row({ id: 3, title: 'حراج پاییز', scope: 'category', itemIds: [], items: [], category: 'گوشواره', groupIds: [], status: 'ended', itemsOnSite: 12 })],
  groups: [{ id: 2, title: 'همکاران' }, { id: 5, title: 'فروشگاه‌ها' }],
  categories: ['گردنبند', 'گوشواره'],
  collections: ['ایرانشهر'],
};

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
});

type Call = [string, { method?: string; body?: string } | undefined];
const sent = (method: string) => (fetchJson.mock.calls as Call[]).filter(([, init]) => init?.method === method)
  .map(([url, init]) => ({ url, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null }));

function open(canManage: boolean) {
  fetchJson.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === '/storefront/sales' && !init?.method) return { data: VIEW };
    if (init?.method === 'POST' || init?.method === 'PUT') return { data: { ...row(), ...JSON.parse(String(init.body)) } };
    return { data: { data: [], total: 0, page: 1, limit: 20 } };
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><SalesSection canManage={canManage} /></QueryClientProvider>);
}

describe('the timed sales of the site in the ERP', () => {
  it('lists each sale with its rules, where it stands and the items it falls on', async () => {
    open(true);
    const first = (await screen.findByText('حراج یلدا')).closest('li') as HTMLElement;
    expect(within(first).getByText('در جریان')).toBeTruthy();
    expect(first.textContent).toContain('۲۰٪ تخفیف');
    expect(first.textContent).toContain('۱ کالای برگزیده');
    expect(first.textContent).toContain('خریداران تکی و همکاران');
    expect(first.textContent).toContain('۱ کالای امروز سایت در دامنهٔ این حراج است');
    const second = screen.getByText('حراج پاییز').closest('li') as HTMLElement;
    expect(within(second).getByText('پایان‌یافته')).toBeTruthy();
    expect(second.textContent).toContain('دستهٔ «گوشواره»');
  });

  it('makes a new sale off by default and sends only the field of its scope', async () => {
    open(true);
    fireEvent.click(await screen.findByRole('button', { name: 'حراج تازه' }));
    const form = screen.getByRole('form', { name: 'حراج تازه' });
    fireEvent.change(within(form).getByLabelText('نام حراج'), { target: { value: 'حراج زمستان' } });
    fireEvent.change(within(form).getByLabelText('روی چه کالاهایی'), { target: { value: 'category' } });
    fireEvent.change(within(form).getByLabelText('دسته'), { target: { value: 'گردنبند' } });
    fireEvent.click(within(form).getByRole('button', { name: 'فروشگاه‌ها' }));
    expect((within(form).getByLabelText('حراج روشن است') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(form).getByRole('button', { name: 'ذخیرهٔ حراج' }));
    await waitFor(() => expect(sent('POST')).toHaveLength(1));
    expect(sent('POST')[0]).toEqual({
      url: '/storefront/sales',
      body: { title: 'حراج زمستان', percent: 10, scope: 'category', itemIds: [], category: 'گردنبند', collection: '', groupIds: [5], startsOn: '', endsOn: '', isActive: false },
    });
  });

  it('edits a sale under the version it read, keeping its chosen items', async () => {
    open(true);
    fireEvent.click(await screen.findByRole('button', { name: 'ویرایش حراج یلدا' }));
    const form = screen.getByRole('form', { name: 'ویرایش حراج حراج یلدا' });
    expect(within(form).getByText('گوشوارهٔ کاشی')).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: 'ذخیرهٔ حراج' }));
    await waitFor(() => expect(sent('PUT')).toHaveLength(1));
    expect(within(form).queryByRole('button', { name: 'بالاتر بردن گوشوارهٔ کاشی' })).toBeNull();
    expect(sent('PUT')[0]).toEqual({
      url: '/storefront/sales/4',
      body: { title: 'حراج یلدا', percent: 20, scope: 'items', itemIds: [7], category: '', collection: '', groupIds: [2], startsOn: '2026-12-01', endsOn: '2026-12-21', isActive: true, version: 3 },
    });
  });

  it('says which chosen item is gone or off the site, and lets a removed group be taken off', async () => {
    fetchJson.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
      if (url === '/storefront/sales' && !init?.method) {
        return { data: { ...VIEW, sales: [row({ groupIds: [2, 99], items: [
          { itemId: 7, code: 'IR-12-ABC', name: 'گوشوارهٔ کاشی', onSite: false, removed: true },
          { itemId: 8, code: 'IR-13-ABC', name: 'گردنبند کاشی', onSite: false, removed: false },
        ], itemIds: [7, 8] })] } };
      }
      return { data: { ...row(), ...JSON.parse(String(init?.body ?? '{}')) } };
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><SalesSection canManage /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'ویرایش حراج یلدا' }));
    const form = screen.getByRole('form', { name: 'ویرایش حراج حراج یلدا' });
    expect(within(form).getByText('از ERP حذف شده است')).toBeTruthy();
    expect(within(form).getByText('اکنون روی سایت نیست')).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: 'گروه حذف‌شده ۹۹' }));
    expect(within(form).queryByRole('button', { name: 'گروه حذف‌شده ۹۹' })).toBeNull();
    fireEvent.click(within(form).getByRole('button', { name: 'ذخیرهٔ حراج' }));
    await waitFor(() => expect(sent('PUT')).toHaveLength(1));
    expect(sent('PUT')[0].body).toMatchObject({ groupIds: [2], itemIds: [7, 8] });
  });

  it('shows no button that changes to a holder of the view key alone', async () => {
    open(false);
    await screen.findByText('حراج یلدا');
    expect(screen.queryByRole('button', { name: 'حراج تازه' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'ویرایش حراج یلدا' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'حذف حراج یلدا' })).toBeNull();
  });
});
