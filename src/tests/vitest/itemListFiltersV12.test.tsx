import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { rialDisplayOf } from '../../lib/rialDisplay';

// v12: the item list is narrowed by category and stock on the server, and the Kardex of an item opens from its menu for whoever
// may read the Kardex report.
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args), isAbortError: () => false }));
const granted = new Set<string>();
vi.mock('../../contexts/AuthContext', () => ({
  useHasPermission: (key: string) => granted.has(key),
  useHasAnyPermission: (keys: readonly string[]) => keys.some(k => granted.has(k)),
  useAuth: () => ({ userPermissions: { permissions: [...granted], isAdmin: false } }),
}));
vi.mock('../../SearchContext', () => ({ useSearch: () => ({ searchQuery: '', debouncedSearchQuery: '', setSearchQuery: () => undefined }) }));
vi.mock('../../hooks/useAppCurrency', () => ({ useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') }));

import ItemsPage from '../../pages/ItemsPage';

const item = { id: 11, type: 'product', code: 'N-101', name: 'گردنبند لوتوس', category: 'گردنبند', unit: 'عدد', current_stock: 4, reorder_point: 0, weighted_average_cost: 0, stocks: {}, version: 1 };
let found = [item];
const STOCK_FILTER = 'وضعیت موجودی';

function server(url: string): Promise<unknown> {
  if (url.startsWith('/items?')) return Promise.resolve({ data: found, total: found.length ? 120 : 0, page: 1, totalPages: found.length ? 3 : 0, stats: { lowStock: 0 } });
  if (url === '/categories') return Promise.resolve([{ id: 1, name: 'گردنبند', type: 'product' }, { id: 2, name: 'مهره', type: 'raw_material' }]);
  if (url === '/warehouses') return Promise.resolve([{ id: 1, name: 'انبار مرکزی', code: 'WH1', is_active: 1 }]);
  if (url.startsWith('/inventory/item-kardex/')) return new Promise(() => undefined);
  return Promise.resolve([]);
}

const lastList = () => Object.fromEntries(new URLSearchParams(String(fetchJson.mock.calls.filter(([u]) => String(u).startsWith('/items?')).at(-1)?.[0]).split('?')[1]));
const pick = (label: string, value: string) => fireEvent.change(screen.getByRole('combobox', { name: label }), { target: { value } });

async function openPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><ItemsPage /></MemoryRouter></QueryClientProvider>);
  await screen.findByText('گردنبند لوتوس');
}

beforeEach(() => {
  found = [item];
  granted.clear();
  granted.add('products.view');
  fetchJson.mockImplementation(server);
});
afterEach(() => { cleanup(); fetchJson.mockReset(); });

describe('item list filters (v12)', () => {
  it('sends the category and the stock to the server from the first page, and drops them with the other list', async () => {
    await openPage();
    expect(screen.queryByRole('option', { name: 'مهره' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));
    await waitFor(() => expect(lastList().page).toBe('2'));
    pick('دسته‌بندی کالا', 'گردنبند');
    await waitFor(() => expect(lastList()).toEqual({ page: '1', limit: '50', type: 'product', category: 'گردنبند' }));
    found = [];
    pick(STOCK_FILTER, 'out_of_stock');
    await waitFor(() => expect(lastList()).toMatchObject({ category: 'گردنبند', stock: 'out_of_stock', page: '1' }));
    expect(await screen.findByText('هیچ کالایی با این شرط‌های جست‌وجو پیدا نشد.')).toBeTruthy();
    found = [item];
    fireEvent.click(screen.getByRole('button', { name: 'مواد اولیه' }));
    await waitFor(() => expect(lastList()).toEqual({ page: '1', limit: '50', type: 'raw_material' }));
  });

  it('opens the Kardex from the menu of an item, only with a permission of the Kardex report', async () => {
    await openPage();
    expect(screen.queryByTitle('عملیات کالا')).toBeNull();
    cleanup();
    granted.add('warehouse.view');
    await openPage();
    fireEvent.click(screen.getByTitle('عملیات کالا'));
    fireEvent.click(await screen.findByText('کاردکس کالا'));
    expect(await screen.findByText('کاردکس و ریز گردش کالا')).toBeTruthy();
    await waitFor(() => expect(fetchJson.mock.calls.some(([u]) => String(u).startsWith('/inventory/item-kardex/11'))).toBe(true));
  });
});
