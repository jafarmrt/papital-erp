import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { WorkBook } from 'xlsx';
import { rialDisplayOf } from '../../lib/rialDisplay';

const { fetchJson, written, toasts } = vi.hoisted(() => ({
  fetchJson: vi.fn(), written: [] as unknown[], toasts: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('../../api', () => ({ fetchJson, isAbortError: () => false }));
vi.mock('react-hot-toast', () => ({ toast: toasts, default: toasts }));
vi.mock('xlsx', async () => {
  const real = await vi.importActual<typeof import('xlsx')>('xlsx');
  return { ...real, writeFile: (book: unknown) => { written.push(book); } };
});
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: () => true, useAuth: () => ({ userPermissions: { permissions: [], isAdmin: true } }) }));
vi.mock('../../SearchContext', () => ({ useSearch: () => ({ searchQuery: '', debouncedSearchQuery: '', setSearchQuery: () => undefined }) }));
vi.mock('../../hooks/useAppCurrency', () => ({ useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') }));

import PricingPage from '../../pages/PricingPage';

afterEach(() => { cleanup(); fetchJson.mockReset(); written.length = 0; toasts.success.mockReset(); toasts.error.mockReset(); });

/**
 * Request 26: a foreign price of the price page is the stored one in its field, its history and its Excel file. Before, the
 * field and the file held one decimal (7.35 became 7.4) and the file read back saved it.
 */
const PRICES = [{ id: 1, itemId: 11, title: 'عمده', price: '7.3500', currency: 'EUR' }, { id: 2, itemId: 11, title: 'فروشگاه', price: '12.3457', currency: 'USD' }, { id: 3, itemId: 11, title: 'همکار', price: '2500000.0000', currency: 'IRR' }];
const PAGE = {
  data: [{ id: 11, type: 'product', code: 'P-11', name: 'گردنبند', category: 'گردنبند', unit: 'عدد', current_stock: 1, weighted_average_cost: 100 }],
  prices: { 11: PRICES }, upcoming: {}, strategies: PRICES.map(p => p.title), total: 1, page: 1, limit: 50, totalPages: 1,
};

/** what an export and a file read: every item, also those beyond the page on the screen */
const ALL = {
  ...PAGE, data: [...PAGE.data, { ...PAGE.data[0], id: 12, code: 'P-12', name: 'دستبند' }],
  prices: { 11: PRICES, 12: [{ id: 4, itemId: 12, title: 'عمده', price: '0.1250', currency: 'EUR' }] }, total: 2,
};

async function openPage(changed = 0) {
  const saved: Array<Record<string, unknown>> = [];
  fetchJson.mockImplementation((url: string, init?: { body?: string }) => {
    if (url.startsWith('/items/pricing-page?')) return Promise.resolve(url.includes('all=true') ? ALL : PAGE);
    if (url === '/items/11/prices/history') return Promise.resolve(PRICES.map(p => ({ ...p, effectiveFrom: '2026-10-01', isRemoval: 0, reason: null, createdAt: null, status: 'current' })));
    if (url === '/items/prices/batch-update') {
      const { updates } = JSON.parse(init?.body ?? '{}') as { updates: Array<Record<string, unknown>> };
      saved.push(...updates);
      return Promise.resolve({ success: true, count: updates.length, changed });
    }
    return Promise.resolve([]);
  });
  const { container } = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><PricingPage /></MemoryRouter></QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getAllByPlaceholderText('مبلغ')).toHaveLength(3));
  return { container, saved, fields: () => (screen.getAllByPlaceholderText('مبلغ') as HTMLInputElement[]).map(f => f.value) };
}

const READ_BACK: Array<[number, string]> = [
  [0, 'هر ۴ قیمت خوانده‌شده از فایل با قیمت ذخیره‌شده یکی بود و چیزی عوض نشد.'],
  [1, '۱ قیمت از ۴ قیمت خوانده‌شده از فایل عوض شد.'],
];

describe('a foreign price on the price page (request 26)', () => {
  it('its field and its history show the stored price, and a new currency keeps it', async () => {
    const { container, saved, fields } = await openPage();
    expect(fields()).toEqual(['۷٫۳۵', '۱۲٫۳۴۵۷', '۲٬۵۰۰٬۰۰۰']);
    const currency = [...container.querySelectorAll('select')].find(s => s.value === 'EUR') as HTMLSelectElement;
    fireEvent.change(currency, { target: { value: 'GBP' } });
    expect(fields()[0]).toBe('۷٫۳۵');
    fireEvent.click(screen.getAllByRole('button', { name: /ذخیره/ })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'ثبت قیمت' }));
    await waitFor(() => expect(saved).toEqual([{ itemId: 11, title: 'عمده', price: '7.35', currency: 'GBP' }]));

    fireEvent.click(screen.getAllByRole('button', { name: /تاریخچه/ })[0]);
    expect(await screen.findByText('۷٫۳۵ یورو')).toBeTruthy();
    expect(screen.getByText('۱۲٫۳۴۵۷ دلار')).toBeTruthy();
    expect(screen.getByText('۲٬۵۰۰٬۰۰۰ ریال')).toBeTruthy();
  });

  it.each(READ_BACK)('its Excel file holds the stored prices of every item, not an unsaved edit; read back, %i changed', async (changed, message) => {
    const { container, saved } = await openPage(changed);
    fireEvent.change(screen.getAllByPlaceholderText('مبلغ')[0], { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: /خروجی اکسل قیمت/ }));
    await waitFor(() => expect(written).toHaveLength(1));
    const { utils, write } = await vi.importActual<typeof import('xlsx')>('xlsx');
    const book = written[0] as WorkBook;
    const [row, second] = utils.sheet_to_json<Record<string, unknown>>(book.Sheets[book.SheetNames[0]]);
    expect([row['قیمت عمده'], row['قیمت فروشگاه'], row['قیمت همکار']]).toEqual([7.35, 12.3457, 2500000]);
    expect([second['کد کالا'], second['قیمت عمده'], second['ارز - قیمت عمده']]).toEqual(['P-12', 0.125, 'EUR']);

    const file = new File([write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer], 'prices.xlsx');
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file] } });
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith(message));
    expect(saved).toEqual(Object.values(ALL.prices).flat().map(p => ({ itemId: p.itemId, title: p.title, price: String(Number(p.price)), currency: p.currency })));
    expect(toasts.error).not.toHaveBeenCalled();
  });
});
