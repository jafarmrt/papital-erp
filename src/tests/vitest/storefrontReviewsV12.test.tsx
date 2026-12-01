import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { cleanReviewText, reviewFirstName, roundedAverage, type ReviewAdminList, type ReviewAdminRow } from '../../lib/storefront/storefrontReviewContracts';

/**
 * v12 phase 12e (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.6): the rules of «نظر خریداران» shared by the server and the
 * site (the first name, the cleaned text, the average), and «نظرهای خریداران» in the ERP: the list by status, the
 * buyer's words as plain text, the decisions and the reply under the review's version, the note beside «رد», and the
 * screen for a holder of the view key alone.
 */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...(args as [])), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});
const permissions = vi.hoisted(() => ({ current: [] as string[] }));
vi.mock('../../contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext');
  return { ...actual, useHasPermission: (key: string) => permissions.current.includes(key) };
});

const StorefrontReviewsPage = (await import('../../pages/StorefrontReviewsPage')).default;

const MARKUP = '<img src=x onerror=alert(1)>';
const rowOf = (over: Partial<ReviewAdminRow> = {}): ReviewAdminRow => ({
  id: 7, itemId: 3, productName: 'انگشتر فیروزه', sku: 'RG-12', stars: 4, text: `خیلی زیبا\n${MARKUP}`, displayName: 'مریم', accountName: 'مریم سادات احمدی',
  orderNumber: '1405001', status: 'pending', reply: '', decidedBy: '', decidedAt: '', repliedBy: '', writtenAt: '2026-11-30T08:30:00.000Z', version: 2, ...over,
});
const listOf = (rows: ReviewAdminRow[], siteOn = false): ReviewAdminList => ({
  data: rows, total: rows.length, page: 1, pageSize: 30, counts: { pending: 1, accepted: 0, rejected: 0 }, siteOn,
});

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  permissions.current = [];
});

type Call = [string, { method?: string; body?: string } | undefined];
const puts = () => (fetchJson.mock.calls as Call[]).filter(([, init]) => init?.method === 'PUT').map(([url, init]) => ({ url, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> }));

function open(at: string, rows: ReviewAdminRow[] = [rowOf()]) {
  fetchJson.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    if (url.startsWith('/storefront/reviews?') && !init) return listOf(rows);
    if (init?.method === 'PUT') return { data: url.endsWith('/site') ? { enabled: true } : rows[0] };
    throw new Error(`unexpected call ${init?.method ?? 'GET'} ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[at]}><StorefrontReviewsPage /></MemoryRouter></QueryClientProvider>);
}

describe('the rules of the reviews', () => {
  it('names a buyer by the first word of the account name only', () => {
    expect(reviewFirstName('  مریم سادات احمدی ')).toBe('مریم');
    expect(reviewFirstName('')).toBe('خریدار');
    expect([...reviewFirstName('ب'.repeat(60))].length).toBe(40);
  });

  it('keeps a text trimmed, with one kind of line end and at most one blank line', () => {
    expect(cleanReviewText('  سلام\r\n\r\n\r\n\r\nپایان  ')).toBe('سلام\n\nپایان');
  });

  it('rounds the average to one decimal', () => {
    expect(roundedAverage(9, 2)).toBe(4.5);
    expect(roundedAverage(13, 3)).toBe(4.3);
    expect(roundedAverage(0, 0)).toBe(0);
  });
});

describe('the screen of the buyers\' reviews', () => {
  it('lists the reviews of a status with the buyer\'s words as plain text, and decides under the version', async () => {
    permissions.current = ['site_reviews.view', 'site_reviews.manage'];
    open('/site-reviews?status=pending');
    const card = await screen.findByText('انگشتر فیروزه', { exact: false });
    const item = card.closest('li') as HTMLElement;
    expect(within(item).getByText(/خیلی زیبا/).textContent).toContain(MARKUP);
    expect(document.querySelector('img')).toBeNull();
    expect(within(item).getByText(/مریم سادات احمدی/)).toBeTruthy();
    expect(within(item).getByText(/نه برای امتیاز کم/)).toBeTruthy();
    expect((fetchJson.mock.calls as Call[])[0][0]).toBe('/storefront/reviews?page=1&status=pending');
    fireEvent.click(within(item).getByRole('button', { name: /پذیرفتن/ }));
    await waitFor(() => expect(puts()).toEqual([{ url: '/storefront/reviews/7/status', body: { status: 'accepted', version: 2 } }]));
    fireEvent.change(within(item).getByRole('textbox'), { target: { value: 'سپاس' } });
    fireEvent.click(within(item).getByRole('button', { name: 'ذخیرهٔ پاسخ' }));
    await waitFor(() => expect(puts()[1]).toEqual({ url: '/storefront/reviews/7/reply', body: { reply: 'سپاس', version: 2 } }));
  });

  it('turns the reviews on the site on for a handler', async () => {
    permissions.current = ['site_reviews.view', 'site_reviews.manage'];
    open('/site-reviews');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'نظر خریداران روی سایت باشد' }));
    await waitFor(() => expect(puts()).toEqual([{ url: '/storefront/reviews/site', body: { enabled: true } }]));
  });

  it('opens one review from a bell, and only shows to a holder of the view key', async () => {
    permissions.current = ['site_reviews.view'];
    open('/site-reviews?review=7');
    await screen.findByText('انگشتر فیروزه', { exact: false });
    expect((fetchJson.mock.calls as Call[])[0][0]).toBe('/storefront/reviews?review=7');
    expect(screen.queryByRole('button', { name: /پذیرفتن/ })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText(/شما فقط می‌توانید ببینید/)).toBeTruthy();
  });
});
