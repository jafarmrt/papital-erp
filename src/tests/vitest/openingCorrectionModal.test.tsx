import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpeningCorrectionPreview, OpeningCorrectionRecord, OpeningCorrectionSheet } from '../../lib/documents/openingCorrection';

const fetchJson = vi.hoisted(() => vi.fn<(url: string, options?: { method?: string; body?: string }) => Promise<unknown>>());
vi.mock('../../api', async () => ({ ...(await vi.importActual<object>('../../api')), fetchJson }));
const granted = vi.hoisted(() => new Set<string>());
vi.mock('../../contexts/AuthContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../../contexts/AuthContext')>()),
  useHasPermission: (key: string) => granted.has(key),
}));

import RunningKardexModal from '../../components/RunningKardexModal';

const correction = (id: number, oldUnitPrice: number, newUnitPrice: number): OpeningCorrectionRecord => ({
  id, date: '2026-07-12', reason: `reason ${id}`, goodsRial: -360_000_000, stockRial: -292_500_000, voucherNumber: 40 + id, voucherStatus: 'draft', createdByName: 'مینا', createdAt: '2026-07-12T08:00:00Z',
  lines: [{ transactionId: 11, oldUnitPrice, newUnitPrice }],
});
const sheet: OpeningCorrectionSheet = {
  itemId: 7, itemCode: 'A-7', itemName: 'صدف', unit: 'عدد', version: 3, earliestDate: '2026-07-12', startDate: '2026-07-12', corrections: [],
  lines: [{ transactionId: 11, date: '2026-03-21', location: 'main', quantity: 800, enteredUnitPrice: 500_000, unitPrice: 500_000 }],
};
const preview: OpeningCorrectionPreview = {
  goodsRial: -360_000_000, stockRial: -292_500_000, used: [{ title: 'بهای کالای مصرف‌شده', amount: -67_500_000 }], stockQuantity: 650, averageBefore: 500_000, averageAfter: 50_000,
};
const kardex = (hasOpeningStock: boolean) => ({
  item: { id: 7, code: 'A-7', name: 'صدف', type: 'raw_material', category: '', unit: 'عدد', currentStock: 650, weightedAverageCost: 500_000, hasOpeningStock },
  summary: { totalIn: 800, totalOut: 150, netBalance: 650, transactionCount: 3, valuation: 325_000_000 }, entries: [], opening: null, locations: ['main'], page: 1, limit: 50, total: 3,
});

let sheetNow = sheet;
let hasOpening = true;
let refusal: string | null = null;
const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <RunningKardexModal itemId={7} isOpen onClose={() => {}} />
  </QueryClientProvider>,
);
const OPEN = { name: 'اصلاح بهای موجودی اولیه' };
const PREVIEW = { name: 'نشان بده چه می‌شود' };
const RECORD = { name: 'ثبت اصلاح' };
const posts = () => fetchJson.mock.calls.filter(([, options]) => options?.method === 'POST').map(([url, options]) => ({ url, body: JSON.parse(options?.body ?? '{}') as Record<string, unknown> }));
const priceField = () => document.getElementById('opening-price-11') as HTMLInputElement;

async function openWindow() {
  show();
  fireEvent.click(await screen.findByRole('button', OPEN));
  const dialog = await screen.findByRole('dialog', { name: /اصلاح بهای موجودی اولیه/ });
  await waitFor(() => expect(priceField()).not.toBeNull());
  return dialog;
}

describe('the opening stock price window of the Kardex', () => {
  beforeEach(() => {
    granted.clear();
    granted.add('accounting.purchase_correction');
    [sheetNow, hasOpening, refusal] = [sheet, true, null];
    fetchJson.mockReset();
    fetchJson.mockImplementation(async (url, options) => {
      if (options?.method === 'POST') {
        if (refusal) throw new Error(refusal);
        return url.endsWith('/preview') ? preview : { id: 1 };
      }
      return url.endsWith('/opening-corrections') ? sheetNow : url.startsWith('/inventory/item-kardex/') ? kardex(hasOpening) : [];
    });
  });
  afterEach(cleanup);

  it('is offered on an item with opening stock, to a user with the permission', async () => {
    show();
    expect(await screen.findByRole('button', OPEN)).not.toBeNull();
    for (const [opening, permitted] of [[false, true], [true, false]] as const) {
      cleanup();
      hasOpening = opening;
      if (!permitted) granted.clear();
      show();
      await screen.findByText('صدف');
      expect(screen.queryByRole('button', OPEN)).toBeNull();
    }
  });

  it('shows the effect before the record, and starts at the last movement of the item', async () => {
    const dialog = await openWindow();
    fireEvent.click(within(dialog).getByRole('button', PREVIEW));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('هیچ قیمتی عوض نشده');
    fireEvent.change(priceField(), { target: { value: '0' } });
    fireEvent.click(within(dialog).getByRole('button', PREVIEW));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('بیشتر از صفر');
    expect(posts()).toEqual([]);

    fireEvent.change(priceField(), { target: { value: '50000' } });
    fireEvent.click(within(dialog).getByRole('button', PREVIEW));
    const effect = await within(dialog).findByRole('region', { name: 'اثر این اصلاح' });
    for (const amount of ['۲۹۲٬۵۰۰٬۰۰۰', '۶۷٬۵۰۰٬۰۰۰', '۳۶۰٬۰۰۰٬۰۰۰', '۶۵۰']) expect(effect.textContent).toContain(amount);

    fireEvent.click(within(dialog).getByRole('button', RECORD));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('دلیل اصلاح');
    fireEvent.change(within(dialog).getByLabelText(/دلیل اصلاح/), { target: { value: 'یک صفر اضافه' } });
    const record = within(dialog).getByRole('button', RECORD);
    fireEvent.click(record);
    fireEvent.click(record);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /اصلاح بهای موجودی اولیه/ })).toBeNull());
    const input = { version: 3, date: '2026-07-12', lines: [{ transactionId: 11, unitPrice: 50_000 }] };
    expect(posts()).toEqual([
      { url: '/items/7/opening-corrections/preview', body: { ...input, reason: '' } },
      { url: '/items/7/opening-corrections', body: { ...input, reason: 'یک صفر اضافه' } },
    ]);
  });

  it('starts after the locked days', async () => {
    sheetNow = { ...sheet, startDate: '2026-07-23' };
    const dialog = await openWindow();
    expect(dialog.textContent).toContain('بسته یا قفل است');
    fireEvent.change(priceField(), { target: { value: '50000' } });
    fireEvent.click(within(dialog).getByRole('button', PREVIEW));
    await within(dialog).findByRole('button', RECORD);
    expect(posts()[0].body.date).toBe('2026-07-23');
  });

  it('asks for the effect again after another price, and keeps the typed price when the server refuses', async () => {
    const dialog = await openWindow();
    fireEvent.change(priceField(), { target: { value: '50000' } });
    fireEvent.click(within(dialog).getByRole('button', PREVIEW));
    await within(dialog).findByRole('button', RECORD);
    fireEvent.change(priceField(), { target: { value: '60000' } });
    expect(within(dialog).queryByRole('button', RECORD)).toBeNull();
    refusal = 'تاریخ اصلاح نمی‌تواند پیش از آخرین گردش باشد.';
    fireEvent.click(within(dialog).getByRole('button', PREVIEW));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('پیش از آخرین گردش');
    expect(priceField().value).toBe('۶۰٬۰۰۰');
  });

  it('takes the last correction back, and not an older one or a price of zero', async () => {
    sheetNow = { ...sheet, version: 5, lines: [{ ...sheet.lines[0], unitPrice: 40_000 }], corrections: [correction(2, 50_000, 40_000), correction(1, 500_000, 50_000)] };
    let dialog = await openWindow();
    const history = within(dialog).getByRole('region', { name: 'اصلاح‌های قبلی' });
    expect(history.textContent).toContain('مینا: reason 2');
    expect(history.textContent).toContain('سند حسابداری ۴۲ (پیش‌نویس)');
    const back = within(history).getAllByRole('button', { name: 'برگرداندن این اصلاح' });
    expect(back).toHaveLength(1);
    fireEvent.click(back[0]);
    fireEvent.click(within(dialog).getByRole('button', PREVIEW));
    await within(dialog).findByRole('button', RECORD);
    expect(posts()[0].body).toMatchObject({ version: 5, reason: 'برگرداندن اصلاح قبلی', lines: [{ transactionId: 11, unitPrice: 50_000 }] });

    cleanup();
    sheetNow = { ...sheet, corrections: [correction(1, 0, 500_000)] };
    dialog = await openWindow();
    expect(within(dialog).queryByRole('button', { name: 'برگرداندن این اصلاح' })).toBeNull();
  });
});
