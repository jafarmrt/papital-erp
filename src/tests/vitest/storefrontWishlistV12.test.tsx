import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { StorefrontProductAdminRow } from '../../lib/storefront/storefrontContracts';
import { MENU_SITE_PAGES } from '../../lib/storefront/storefrontMenuRules';

/**
 * v12 phase 12c (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.4): «علاقه‌مندی‌ها» in the ERP. «کالاهای سایت» shows how
 * many buyer accounts keep each product (never whose), and the switch «علاقه‌مندی‌ها روی سایت باشد» above it, sent its
 * target state by a user who may change the site; a user who may only see it sees it off-limits. The menus may lead to
 * «علاقه‌مندی‌ها».
 */
const fetchJson = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...args), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});

const { StorefrontProductsSection } = await import('../../components/storefront/StorefrontProductsSection');
const { RialDisplayProvider } = await import('../../contexts/RialDisplayContext');

const ROW: StorefrontProductAdminRow = {
  itemId: 7, code: 'WL-1', name: 'گوشواره', category: '', collections: [], hasCover: true, retailPrice: '8900000', sellable: 3,
  published: true, slug: 'wl-1', seoTitle: '', seoDescription: '', sortOrder: 0, version: 2, blocker: null,
  compareAtPrice: null, discountPercent: null, wishlisted: 12,
};
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={client()}><RialDisplayProvider>{node}</RialDisplayProvider></QueryClientProvider>);

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
});

const list = async (enabled: boolean, canManage = true) => {
  // the server keeps the switch: a read after the change sees it
  let on = enabled;
  fetchJson.mockImplementation(async (_url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'PUT') {
      on = (JSON.parse(init.body ?? '{}') as { enabled: boolean }).enabled;
      return { success: true, data: { enabled: on } };
    }
    return { data: [ROW], total: 1, publishedCount: 1, page: 1, limit: 50, wishlistEnabled: on };
  });
  wrap(<StorefrontProductsSection canManage={canManage} />);
  await screen.findByText('گوشواره');
};

describe('«علاقه‌مندی‌ها» in «کالاهای سایت»', () => {
  it('counts the accounts that keep each product in a column of its own', async () => {
    await list(false);
    const table = screen.getByRole('table');
    const headers = within(table).getAllByRole('columnheader').map(h => h.textContent);
    const column = headers.indexOf('علاقه‌مندی');
    expect(column).toBeGreaterThan(-1);
    const cells = within(table).getAllByRole('row')[1].querySelectorAll('td');
    expect(cells[column].textContent).toBe('۱۲');
  });

  it('turns the switch on with its target state and says what it does', async () => {
    await list(false);
    const box = screen.getByRole('checkbox', { name: /علاقه‌مندی‌ها و «اخیراً دیده‌اید» روی سایت باشد/ });
    expect((box as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/تا این کلید خاموش است، سایت دکمهٔ قلب/)).toBeTruthy();
    fireEvent.click(box);
    await waitFor(() => expect(fetchJson).toHaveBeenCalledWith('/storefront/wishlist/site', { method: 'PUT', body: JSON.stringify({ enabled: true }) }));
    await waitFor(() => expect((screen.getByRole('checkbox', { name: /روی سایت باشد/ }) as HTMLInputElement).checked).toBe(true));
    expect(screen.getByText(/فهرست هیچ خریداری این‌جا دیده نمی‌شود/)).toBeTruthy();
  });

  it('is shown but cannot be changed by a user who may only see the site', async () => {
    await list(true, false);
    const box = screen.getByRole('checkbox', { name: /روی سایت باشد/ }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
  });
});

describe('«علاقه‌مندی‌ها» in the menus', () => {
  it('is a page of the site a menu may lead to, at the site\'s own address', () => {
    expect(MENU_SITE_PAGES.wishlist).toEqual({ title: 'علاقه‌مندی‌ها', path: '/account/wishlist' });
  });
});
