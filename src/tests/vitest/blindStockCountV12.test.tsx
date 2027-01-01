import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import InventoryAuditPage from '../../pages/InventoryAuditPage';
import { auditSheetRowsUrls } from '../../lib/inventoryAudit/auditSheetPage';
import type { User } from '../../types';

// v12: the stock count is blind and comes in pages. The book stock and the differences stay off the screen until the count
// ends; then the counted items are read again, the ones that moved since are said, and only the counted ones are recorded.
const fetchJson = vi.fn();
vi.mock('../../api', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  isAbortError: (err: unknown) => (err as { name?: string } | null)?.name === 'AbortError',
}));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});

const admin: User = { id: 1, username: 'admin', full_name: 'مدیر', role: 'admin' };
const PAGE = 50;
// 120 items: the book stock of item n is 1000 + n, a number that is nowhere else on the screen
const all = Array.from({ length: 120 }, (_, i) => ({
  id: i + 1, code: `C-${String(i + 1).padStart(3, '0')}`, name: `کالای ${i + 1}`, unit: 'عدد', category: i % 2 ? 'سنگ' : 'سیم',
  system_stock: 1001 + i, physical_stock: '', location: 'main',
}));
let moved: Record<number, number> = {};
let rowsFail = false;
const READ_FAILED = 'اتصال قطع شد';
const posted: Array<{ items: Array<Record<string, unknown>> }> = [];

function server(url: string, init?: { method?: string; body?: string }): Promise<unknown> {
  if (url === '/warehouses') return Promise.resolve([{ id: 1, code: 'main', name: 'انبار مرکزی', is_active: 1 }]);
  if (url === '/documents/next-ref?type=audit') return Promise.resolve({ nextRef: 'AUD-7' });
  if (url.startsWith('/documents/audit-items')) {
    const params = new URLSearchParams(url.split('?')[1]);
    const ids = params.get('ids');
    if (ids) {
      if (rowsFail) return Promise.reject(new Error(READ_FAILED));
      return Promise.resolve(all.filter(r => ids.split(',').includes(String(r.id))).map(r => ({ ...r, system_stock: moved[r.id] ?? r.system_stock })));
    }
    const rows = all.filter(r => !params.get('category') || r.category === params.get('category'))
      .filter(r => !params.get('search') || r.name.includes(params.get('search') as string));
    const page = Number(params.get('page'));
    return Promise.resolve({ data: rows.slice((page - 1) * PAGE, page * PAGE), total: rows.length, page, limit: PAGE, totalPages: Math.ceil(rows.length / PAGE), categories: ['سنگ', 'سیم'] });
  }
  if (url === '/documents' && init?.method === 'POST') {
    posted.push(JSON.parse(String(init.body)));
    return Promise.resolve({ success: true, docId: 90, refNumber: 'AUD-7' });
  }
  if (url === '/inventory/integrity-audit') return Promise.resolve({ summary: {}, audits: [], warehouses: [] });
  return Promise.resolve([]);
}

async function openSheet() {
  fetchJson.mockImplementation(server);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><InventoryAuditPage user={admin} /></MemoryRouter></QueryClientProvider>);
  await screen.findByText('کالای 1');
}

const count = (n: number) => screen.getByRole<HTMLInputElement>('textbox', { name: `شمار کالای ${n}` });
const type = (n: number, value: string) => fireEvent.change(count(n), { target: { value } });
const finish = () => fireEvent.click(screen.getByRole('button', { name: /پایان شمارش/ }));
const submit = () => screen.findByRole<HTMLButtonElement>('button', { name: /ثبت نهایی سند انبارگردانی/ });
const shownItems = () => screen.getAllByRole('textbox', { name: /^شمار کالای/ }).map(i => i.getAttribute('aria-label')!.replace('شمار کالای ', ''));

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  posted.length = 0;
  moved = {};
  rowsFail = false;
});

describe('blind stock count (v12)', () => {
  it('shows one page of items and no book stock or difference before the count ends', async () => {
    await openSheet();
    expect(shownItems()).toHaveLength(PAGE);
    type(1, '990');
    expect(document.body.textContent).not.toContain('۱٬۰۰۱');
    expect(screen.queryByText(/کسری|اضافی|بدون مغایرت/)).toBeNull();
    expect(screen.queryByRole('columnheader', { name: /موجودی دفتری/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /کپی موجودی دفتری/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /ثبت نهایی/ })).toBeNull();
  });

  it('keeps the counts of other pages, reviews only the counted items with the different ones first, and records them', async () => {
    await openSheet();
    type(1, '1001');
    fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));
    await screen.findByText('کالای 51');
    type(51, '1000');
    fireEvent.click(screen.getByRole('button', { name: 'صفحه قبل' }));
    await screen.findByText('کالای 1');
    expect(count(1).value).toBe('1001');

    finish();
    await submit();
    expect(shownItems()).toEqual(['51', '1']);
    expect(screen.getByText('−۵۱ (کسری)')).toBeTruthy();
    expect(screen.getByText('بدون مغایرت (۰)')).toBeTruthy();
    expect(posted).toHaveLength(0);

    fireEvent.click(await submit());
    fireEvent.click(await screen.findByRole('button', { name: 'ثبت قطعی انبارگردانی' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].items.map(i => [i.itemId, i.system_stock, i.physical_stock])).toEqual([[1, 1001, 1001], [51, 1051, 1000]]);
    // the next count starts blind and empty
    await screen.findByText('کالای 2');
    expect(count(1).value).toBe('');
    expect(screen.queryByRole('columnheader', { name: /موجودی دفتری/ })).toBeNull();
  });

  it('an item that moved during the count waits until its count is typed again or confirmed', async () => {
    await openSheet();
    type(1, '1001');
    type(2, '1002');
    moved = { 1: 995, 2: 990 };
    finish();
    expect((await submit()).disabled).toBe(true);
    expect(screen.getByText(/از ۱٬۰۰۱ به ۹۹۵ رسیده است/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'تأیید شمار کالای 1' }));
    expect((await submit()).disabled).toBe(true);
    type(2, '990');
    expect(screen.queryByText(/در طول شمارش از/)).toBeNull();
    fireEvent.click(await submit());
    fireEvent.click(await screen.findByRole('button', { name: 'ثبت قطعی انبارگردانی' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].items.map(i => [i.itemId, i.system_stock, i.physical_stock])).toEqual([[1, 995, 1001], [2, 990, 990]]);
  });

  it('goes back to the count with the counts kept, and a failed read of the book stock leaves the count as it was', async () => {
    await openSheet();
    type(3, '5');
    rowsFail = true;
    finish();
    expect(await screen.findByText(READ_FAILED)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /ثبت نهایی/ })).toBeNull();
    expect(count(3).value).toBe('5');
    rowsFail = false;
    finish();
    await submit();
    expect(shownItems()).toEqual(['3']);
    fireEvent.click(screen.getByRole('button', { name: 'بازگشت به شمارش' }));
    await waitFor(() => expect(shownItems()).toHaveLength(PAGE));
    expect(count(3).value).toBe('5');
  });

  it('asks the server for the search and the category, from the first page', async () => {
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));
    await screen.findByText('کالای 51');
    fireEvent.change(screen.getByDisplayValue('تمام دسته‌بندی‌ها'), { target: { value: 'سنگ' } });
    await screen.findByText('کالای 2');
    expect(shownItems().slice(0, 2)).toEqual(['2', '4']);
    fireEvent.change(screen.getByPlaceholderText(/جست‌وجوی کد یا نام/), { target: { value: 'کالای 12' } });
    await waitFor(() => expect(shownItems()).toEqual(['12', '120']));
    const last = new URLSearchParams(String(fetchJson.mock.calls.filter(([u]) => String(u).includes('audit-items')).at(-1)?.[0]).split('?')[1]);
    expect(Object.fromEntries(last)).toEqual({ location: 'main', page: '1', search: 'کالای 12', category: 'سنگ' });
  });

  it('reads the counted items in parts that fit one address', () => {
    const ids = Array.from({ length: 450 }, (_, i) => i + 1);
    const urls = auditSheetRowsUrls('main', ids);
    expect(urls).toHaveLength(3);
    expect(urls.flatMap(u => (new URLSearchParams(u.split('?')[1]).get('ids') as string).split(',').map(Number))).toEqual(ids);
  });
});
