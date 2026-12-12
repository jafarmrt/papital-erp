import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { StorefrontProductAdminRow } from '../../lib/storefront/storefrontContracts';

/**
 * v12 phase 10h (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ح», §7.5 proposal 8): the «قیمت پیش از تخفیف» of an
 * item of the site in the ERP. The editor sends it only for a user with `products.edit_price` (the server refuses a
 * change without it); without it the field is read-only and left out of the save, so a «مدیر سایت» can still save the
 * rest. The list shows it struck through with the server's percent, or why the site does not show it.
 */
const displayUnit = vi.hoisted(() => ({ current: 'RIAL' }));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => displayUnit.current, useRialDisplay: () => rialDisplayOf(displayUnit.current) };
});
const fetchJson = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...args), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});
const permissions = vi.hoisted(() => ({ current: [] as string[] }));
vi.mock('../../contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext');
  return { ...actual, useHasPermission: (key: string) => permissions.current.includes(key) };
});

const { StorefrontProductEditor } = await import('../../components/storefront/StorefrontProductEditor');
const { StorefrontProductsSection } = await import('../../components/storefront/StorefrontProductsSection');
const { RialDisplayProvider } = await import('../../contexts/RialDisplayContext');

const ROW: StorefrontProductAdminRow = {
  itemId: 7, code: 'CA-1', name: 'گوشواره', category: '', collections: [], hasCover: true, retailPrice: '8900000', sellable: 3,
  published: true, slug: 'ca-1', seoTitle: '', seoDescription: '', sortOrder: 0, version: 2, blocker: null,
  compareAtPrice: '11200000', discountPercent: 20, wishlisted: 0,
};
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={client()}><RialDisplayProvider>{node}</RialDisplayProvider></QueryClientProvider>);
const sentBody = () => JSON.parse(String((fetchJson.mock.calls.at(-1)?.[1] as { body?: string } | undefined)?.body ?? '{}')) as Record<string, unknown>;

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  permissions.current = [];
});

describe('the price before a discount in the editor', () => {
  it('is read-only without products.edit_price and is left out of the save, as the server refuses a change', async () => {
    permissions.current = ['storefront.view', 'storefront.manage'];
    fetchJson.mockResolvedValue({ data: ROW });
    wrap(<StorefrontProductEditor row={ROW} onClose={() => undefined} />);
    const field = screen.getByLabelText(/قیمت پیش از تخفیف/) as HTMLInputElement;
    expect(field.disabled).toBe(true);
    expect(screen.getByText('تغییر قیمت پیش از تخفیف مجوز ویرایش قیمت کالا را هم می‌خواهد.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(fetchJson).toHaveBeenCalled());
    expect('compareAtPrice' in sentBody()).toBe(false);
  });

  it('is sent with products.edit_price, and an empty field removes it', async () => {
    permissions.current = ['storefront.view', 'storefront.manage', 'products.edit_price'];
    fetchJson.mockResolvedValue({ data: ROW });
    wrap(<StorefrontProductEditor row={ROW} onClose={() => undefined} />);
    const field = screen.getByLabelText(/قیمت پیش از تخفیف/) as HTMLInputElement;
    expect(field.disabled).toBe(false);
    expect(screen.getByText(/فقط قیمتی را بنویسید که کالا واقعاً به آن فروخته شده است/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(fetchJson).toHaveBeenCalled());
    expect(sentBody().compareAtPrice).toBe('11200000');
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(2));
    expect(sentBody().compareAtPrice).toBeNull();
  });
});

describe('the price before a discount in the list', () => {
  const list = async (row: StorefrontProductAdminRow) => {
    fetchJson.mockResolvedValue({ data: [row], total: 1, publishedCount: 1, page: 1, limit: 50 });
    wrap(<StorefrontProductsSection canManage />);
    await screen.findByText('گوشواره');
  };

  it('shows it struck through with the server\'s percent', async () => {
    await list(ROW);
    expect(screen.getByText(/پیش از تخفیف/).textContent).toContain('۲۰٪');
  });

  it('keeps the hidden action heading inside the scrolling box, so a phone does not scroll sideways (site review fix 4b)', async () => {
    await list(ROW);
    const hidden = screen.getByText('کار');
    expect(hidden.className).toContain('sr-only');
    const box = hidden.closest('[data-products-scroll]');
    expect(box?.className).toContain('overflow-x-auto');
    // an absolutely placed element is clipped by a scrolling box only when that box is its containing block
    expect(box?.className.split(' ')).toContain('relative');
  });

  it('says why the site does not show one that is not above the retail price', async () => {
    await list({ ...ROW, compareAtPrice: '8900000', discountPercent: null });
    expect(screen.getByText(/از قیمت تکی بیشتر نیست، پس روی سایت نشان داده نمی‌شود/)).toBeTruthy();
  });
});
