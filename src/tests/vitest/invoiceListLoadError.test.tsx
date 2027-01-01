import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import InvoicesListPage from '../../pages/InvoicesListPage';
import { SearchProvider } from '../../SearchContext';

// v9.0.342 (TD-797, finding B08-28): a failed documents list read shows the server's message and a retry button, never the
// «no document matches the filters» empty state
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('react-hot-toast', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
  default: { success: vi.fn(), error: vi.fn() },
}));

const EMPTY = 'سندی مطابق شرط‌های جست‌وجو یافت نشد.';

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SearchProvider>
        <MemoryRouter><InvoicesListPage /></MemoryRouter>
      </SearchProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
});

describe('documents list load error (TD-797)', () => {
  it('a refused list shows the server message and loads again on retry', async () => {
    const reason = 'دسترسی غیرمجاز برای این عملیات';
    let refuse = true;
    fetchJson.mockImplementation((url: string) => {
      if (url.startsWith('/documents?') || url.startsWith('/documents/summary')) {
        return refuse
          ? Promise.reject(Object.assign(new Error(reason), { status: 403 }))
          : Promise.resolve({ data: [{ id: 1, type: 'invoice', status: 'final', ref_number: 'INV-1', date: '2026-10-01', currency: 'IRR', totalAmount: 100 }], total: 1, page: 1, totalPages: 1 });
      }
      return Promise.resolve([]);
    });
    renderPage();
    expect(await screen.findAllByText(new RegExp(reason))).toHaveLength(2);
    expect(screen.getByText('فهرست اسناد از سرور خوانده نشد')).toBeTruthy();
    expect(screen.queryByText(EMPTY)).toBeNull();
    // full review, package 9: nor do the cards and the page bar count the documents that were not read as none
    expect(screen.getByText('— سند ثبت‌شده')).toBeTruthy();
    expect(screen.getByText('— فاکتور فروش نهایی')).toBeTruthy();
    expect(screen.getByText(/نمایش — از مجموع — سند/)).toBeTruthy();

    // the totals are a read of their own, with a button of their own
    refuse = false;
    for (const again of screen.getAllByText('تلاش دوباره')) fireEvent.click(again);
    expect(await screen.findByText('INV-۱')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(new RegExp(reason))).toBeNull());
  });

  it('a document whose details were not read says so in its window, and reads again on retry', async () => {
    const row = { id: 1, type: 'invoice', status: 'final', ref_number: 'INV-1', date: '2026-10-01', currency: 'IRR', totalAmount: 100, items: [{ item_id: 4, name: 'گردنبند', quantity: 1, unit_price: 100 }] };
    let refuse = true;
    fetchJson.mockImplementation((url: string) => {
      if (url.startsWith('/documents?')) return Promise.resolve({ data: [row], total: 1, page: 1, totalPages: 1 });
      if (url === '/documents/1') return refuse ? Promise.reject(new Error('Internal Server Error')) : Promise.resolve(row);
      return Promise.resolve([]);
    });
    renderPage();
    await screen.findByText('INV-۱');
    fireEvent.click(screen.getByTitle('مشاهده ریز اقلام و ارقام سند'));
    expect(await screen.findByText(/جزئیات کامل این سند از سرور خوانده نشد/)).toBeTruthy();
    expect(screen.getByText('گردنبند')).toBeTruthy();
    refuse = false;
    fireEvent.click(screen.getByText('تلاش دوباره'));
    await waitFor(() => expect(screen.queryByText(/جزئیات کامل این سند از سرور خوانده نشد/)).toBeNull());
  });

  it('an empty answer still shows the empty state', async () => {
    fetchJson.mockImplementation((url: string) => Promise.resolve(url.startsWith('/documents?') ? { data: [], total: 0, page: 1, totalPages: 1 } : []));
    renderPage();
    expect(await screen.findByText(EMPTY)).toBeTruthy();
    expect(screen.queryByText('فهرست اسناد از سرور خوانده نشد')).toBeNull();
  });
});
