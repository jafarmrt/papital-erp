import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CampaignRow, CampaignsView } from '../../lib/storefront/storefrontCampaignContracts';

/**
 * v12 phase 11c (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.5): a «صفحهٔ ویژه» that goes with a sale, in the ERP. The
 * editor offers the sales not removed, with where each stands; a page of a sale's items asks for its sale and has no
 * code field (a code never works on sale items), and what it sends carries the sale and no code. A page whose sale was
 * removed since names it as removed instead of silently dropping it.
 */
const fetchJson = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...args), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});

const { StorefrontCampaignEditor } = await import('../../components/storefront/StorefrontCampaignEditor');

const SALES: CampaignsView['sales'] = [
  { id: 4, title: 'حراج زمستان', percent: 20, status: 'live', endsOn: '2026-12-21' },
  { id: 3, title: 'حراج پاییز', percent: 30, status: 'ended', endsOn: '2026-11-20' },
];
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrap = (node: React.ReactNode) => render(<QueryClientProvider client={client()}>{node}</QueryClientProvider>);
const sentBody = () => JSON.parse(String((fetchJson.mock.calls.find(c => String(c[0]).includes('/storefront/campaigns') && (c[1] as { method?: string } | undefined)?.method)?.[1] as { body?: string } | undefined)?.body ?? '{}')) as Record<string, unknown>;

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
});

describe('a campaign page that goes with a sale', () => {
  it('offers the sales with where each stands, and a page of a sale\'s items sends its sale and no code', async () => {
    fetchJson.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'POST') return { data: { ...JSON.parse(init.body ?? '{}'), id: 9, version: 1 } };
      return { data: [] };
    });
    wrap(<StorefrontCampaignEditor campaign={null} collections={['یلدا']} sales={SALES} onClose={() => undefined} />);
    expect(screen.getByLabelText('حراجی که روی صفحه دیده می‌شود (اختیاری)')).toBeTruthy();
    expect(screen.getByRole('option', { name: /حراج زمستان، ۲۰٪ تا .* \(در جریان\)/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /حراج پاییز، ۳۰٪ تا .* \(پایان‌یافته\)/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/کد تخفیفی که روی صفحه دیده می‌شود/), { target: { value: 'YALDA' } });

    fireEvent.click(screen.getByRole('radio', { name: 'کالاهای یک حراج' }));
    expect(screen.queryByLabelText(/کد تخفیفی که روی صفحه دیده می‌شود/)).toBeNull();
    fireEvent.change(screen.getByLabelText('حراج این صفحه'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('عنوان صفحه'), { target: { value: 'حراج زمستان' } });
    fireEvent.change(screen.getByLabelText(/نشانی لاتین/), { target: { value: 'winter-sale' } });
    fireEvent.click(screen.getByRole('button', { name: /ذخیره/ }));
    await waitFor(() => expect(sentBody()).toMatchObject({ source: 'sale', saleId: 4, discountCode: '', itemIds: [], collection: '' }));
  });

  it('names a removed sale of a kept page as removed', () => {
    const row = {
      id: 2, version: 3, status: 'live', hero: null, products: [], slug: 'old-sale', title: 'حراج قدیمی', summary: '', body: '', heroAssetId: null,
      source: 'sale', collection: '', itemIds: [], saleId: 99, discountCode: '', startsOn: '', endsOn: '', homeBanner: false, isActive: true, countdown: false, facts: [], partsPageId: null, partsFirst: false, listTitle: '',
    } as CampaignRow;
    wrap(<StorefrontCampaignEditor campaign={row} collections={[]} sales={SALES} onClose={() => undefined} />);
    expect((screen.getByLabelText('حراج این صفحه') as HTMLSelectElement).value).toBe('99');
    expect(screen.getByRole('option', { name: 'حراجِ حذف‌شده' })).toBeTruthy();
    expect(screen.getByText(/حراج این صفحه حذف شده/)).toBeTruthy();
    // site design piece 10: a countdown that could never show says so
    expect(screen.queryByText(/شمارش معکوس روی سایت دیده نمی‌شود/)).toBeNull();
    fireEvent.click(screen.getByLabelText('شمارش معکوس تا پایان'));
    expect(screen.getByText(/شمارش معکوس روی سایت دیده نمی‌شود/)).toBeTruthy();
  });
});

describe('the countdown and the news cards in the editor (site design piece 10)', () => {
  it('sends the countdown and the cards in the owner\'s order', async () => {
    fetchJson.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'POST') return { data: { ...JSON.parse(init.body ?? '{}'), id: 9, version: 1 } };
      return { data: [] };
    });
    wrap(<StorefrontCampaignEditor campaign={null} collections={['یلدا']} sales={SALES} onClose={() => undefined} />);
    fireEvent.change(screen.getByLabelText('عنوان صفحه'), { target: { value: 'هدیهٔ زمستان' } });
    fireEvent.change(screen.getByLabelText(/نشانی لاتین/), { target: { value: 'winter' } });
    fireEvent.click(screen.getByRole('radio', { name: 'کالاهای یک حراج' }));
    fireEvent.change(screen.getByLabelText('حراج این صفحه'), { target: { value: '4' } });
    fireEvent.click(screen.getByLabelText('شمارش معکوس تا پایان'));
    const add = screen.getByRole('button', { name: 'کارت خبر تازه' });
    for (let i = 0; i < 3; i++) fireEvent.click(add);
    expect((add as HTMLButtonElement).disabled).toBe(true);
    const titles = screen.getAllByLabelText('عنوان کارت');
    fireEvent.change(titles[0], { target: { value: 'آخرین روز سفارش' } });
    fireEvent.change(titles[1], { target: { value: 'آمادهٔ هدیه می‌رسد' } });
    fireEvent.change(screen.getAllByLabelText('آیکون')[1], { target: { value: 'gift' } });
    fireEvent.click(screen.getByRole('button', { name: 'حذف کارت خبر ۳' }));
    fireEvent.click(screen.getByRole('button', { name: 'کارت خبر ۲ بالاتر' }));
    fireEvent.click(screen.getByRole('button', { name: /ذخیره/ }));
    await waitFor(() => expect(sentBody()).toMatchObject({
      countdown: true, saleId: 4,
      facts: [{ icon: 'gift', title: 'آمادهٔ هدیه می‌رسد', text: '' }, { icon: 'clock', title: 'آخرین روز سفارش', text: '' }],
    }));
  });
});
