import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PurchaseCorrectionPreview, PurchaseCorrectionSheet } from '../../lib/documents/purchaseCorrection';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';

const fetchJson = vi.hoisted(() => vi.fn<(url: string, options?: { method?: string; body?: string }) => Promise<unknown>>());
vi.mock('../../api', async () => ({ ...(await vi.importActual<object>('../../api')), fetchJson }));
const granted = vi.hoisted(() => new Set<string>());
vi.mock('../../contexts/AuthContext', () => ({
  useHasAnyPermission: (keys: readonly string[]) => keys.some(k => granted.has(k)),
  useHasPermission: (key: string) => granted.has(key),
}));

import { InvoiceDetailsModal } from '../../components/invoices/list/InvoiceDetailsModal';

const sheet: PurchaseCorrectionSheet = {
  isCount: false, documentId: 7, refNumber: 'R-7', date: '2026-11-01', partyName: 'بازرگانی نمونه', currency: 'IRR', exchangeRate: 1, version: 3,
  lines: [
    { documentItemId: 11, itemId: 1, itemCode: 'A-1', itemName: 'صدف', unit: 'عدد', quantity: 10, issuedUnitPrice: 1_000_000, issuedDiscount: 0, unitPrice: 1_000_000, discount: 0, donated: false, earliestDate: '2026-11-20' },
    { documentItemId: 12, itemId: 2, itemCode: 'A-2', itemName: 'مهره', unit: 'عدد', quantity: 5, issuedUnitPrice: 0, issuedDiscount: 0, unitPrice: 0, discount: 0, donated: false, earliestDate: '2026-11-01' },
  ],
  corrections: [],
};
const preview: PurchaseCorrectionPreview = {
  amount: -9_000_000, currency: 'IRR', goodsRial: -9_000_000, stockRial: -5_400_000, donatedRial: 0, foundRial: 0, used: [{ title: 'بهای کالای فروش‌رفته', amount: -3_600_000 }],
  items: [{ itemId: 1, itemName: 'صدف', unit: 'عدد', stockQuantity: 6, averageBefore: 1_000_000, averageAfter: 100_000 }],
};
const doc = (more: Partial<InvoiceListDocument> = {}) => ({
  id: 7, type: 'receipt', ref_number: 'R-7', date: '2026-11-01', user: 'ali', status: 'final', currency: 'IRR', payableAmount: 10_000_000, paidAmount: 4_000_000, version: 3, ...more,
}) as unknown as InvoiceListDocument;

const loadData = vi.fn();
const reload = vi.fn();
const show = (document: InvoiceListDocument) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <InvoiceDetailsModal selectedDocDetails={document} setSelectedDocDetails={() => {}} setSettlementDoc={() => {}} printFromDetails={() => {}} loadData={loadData} reload={reload} canSettle={false} />
  </QueryClientProvider>,
);
const REFUSAL = 'تاریخ اصلاح نمی‌تواند پیش از آخرین گردش باشد.';
const MENU = { name: 'کارهای بیشتر این خرید' };
const OPEN = { name: 'اصلاح بهای خرید' };
const posts = () => fetchJson.mock.calls.filter(([, options]) => options?.method === 'POST').map(([url, options]) => ({ url, body: JSON.parse(options?.body ?? '{}') as Record<string, unknown> }));

async function openWindow() {
  show(doc());
  fireEvent.click(screen.getByRole('button', MENU));
  fireEvent.click(screen.getByRole('button', OPEN));
  const dialog = await screen.findByRole('dialog', { name: /اصلاح بهای خرید سند/ });
  await waitFor(() => expect(document.getElementById('correction-price-11')).not.toBeNull());
  return dialog;
}
const typePrice = (id: number, text: string) => fireEvent.change(document.getElementById(`correction-price-${id}`) as HTMLInputElement, { target: { value: text } });

describe('the purchase price correction window', () => {
  beforeEach(() => {
    granted.clear();
    granted.add('accounting.purchase_correction');
    loadData.mockReset();
    reload.mockReset();
    fetchJson.mockReset();
    fetchJson.mockImplementation(async (url, options) => (url.endsWith('/preview') ? preview : options?.method === 'POST' ? { id: 1 } : url.endsWith('/price-corrections') ? sheet : []));
  });
  afterEach(cleanup);

  it('is offered on a final receipt only, to a user with the permission, beside the costs of the purchase', async () => {
    show(doc());
    fireEvent.click(screen.getByRole('button', MENU));
    expect(screen.queryByRole('button', OPEN)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'هزینه‌های خرید' }));
    expect(await screen.findByRole('dialog', { name: /هزینه‌های خرید سند/ })).not.toBeNull();
    for (const [document, permitted] of [[doc({ status: 'draft' }), true], [doc({ type: 'invoice' }), true], [doc(), false]] as const) {
      cleanup();
      if (!permitted) granted.clear();
      show(document);
      expect(screen.queryByRole('button', MENU)).toBeNull();
    }
  });

  it('shows what the right price changes before it can be recorded', async () => {
    const dialog = await openWindow();
    expect(within(dialog).queryByRole('button', { name: 'ثبت اصلاح' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('هیچ قیمتی عوض نشده');
    expect(posts()).toEqual([]);

    typePrice(11, '100000');
    expect(dialog.textContent).toContain('به بعد، چون کالا تا آن روز گردش داشته است');
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    const effect = await within(dialog).findByRole('region', { name: 'اثر این اصلاح' });
    expect(effect.textContent).toContain('«بازرگانی نمونه» ۹٬۰۰۰٬۰۰۰ ریال کم می‌شود');
    expect(effect.textContent).toContain('۳٬۰۰۰٬۰۰۰ ریال بیشتر از قیمت درست پرداخته‌اید');
    expect(effect.textContent).toContain('از ۱٬۰۰۰٬۰۰۰ به ۱۰۰٬۰۰۰ ریال');
    expect(effect.textContent).toContain('بهای کالای فروش‌رفته: ۳٬۶۰۰٬۰۰۰ ریال کم می‌شود');

    fireEvent.click(within(dialog).getByRole('button', { name: 'ثبت اصلاح' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('دلیل اصلاح');
    fireEvent.change(within(dialog).getByLabelText(/دلیل اصلاح/), { target: { value: 'یک صفر اضافه' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'ثبت اصلاح' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(loadData).toHaveBeenCalledTimes(1);
    const sent = posts();
    expect(sent.map(p => p.url)).toEqual(['/documents/7/price-corrections/preview', '/documents/7/price-corrections']);
    expect(sent[1].body).toMatchObject({ version: 3, reason: 'یک صفر اضافه', lines: [{ documentItemId: 11, unitPrice: 100_000, discount: 0, donated: false }] });
    expect(screen.queryByRole('dialog', { name: /اصلاح بهای خرید سند/ })).toBeNull();
  });

  it('asks for the preview again after another price, and marks a free line as really donated', async () => {
    const dialog = await openWindow();
    typePrice(11, '100000');
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    await within(dialog).findByRole('button', { name: 'ثبت اصلاح' });
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('checkbox'));
    expect(within(dialog).queryByRole('button', { name: 'ثبت اصلاح' })).toBeNull();
    expect(within(dialog).queryByRole('region', { name: 'اثر این اصلاح' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    await within(dialog).findByRole('button', { name: 'ثبت اصلاح' });
    expect(posts()[1].body.lines).toEqual([
      { documentItemId: 11, unitPrice: 100_000, discount: 0, donated: false }, { documentItemId: 12, unitPrice: 0, discount: 0, donated: true },
    ]);
  });

  it('sends nothing while a typed amount cannot be read', async () => {
    const dialog = await openWindow();
    typePrice(11, '100000');
    const discount = document.getElementById('correction-discount-11') as HTMLInputElement;
    fireEvent.change(discount, { target: { value: '۱۲٬۵' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    expect(posts()).toEqual([]);
    expect(discount.validationMessage).not.toBe('');
    fireEvent.change(discount, { target: { value: '12500' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    await within(dialog).findByRole('button', { name: 'ثبت اصلاح' });
    expect(posts()[0].body.lines).toEqual([{ documentItemId: 11, unitPrice: 100_000, discount: 12_500, donated: false }]);
  });

  it('keeps the typed prices and shows the reason when the server refuses', async () => {
    fetchJson.mockImplementation(async (url, options) => {
      if (options?.method === 'POST') throw Object.assign(new Error('refused'), { message: REFUSAL });
      return url.endsWith('/price-corrections') ? sheet : [];
    });
    const dialog = await openWindow();
    typePrice(11, '100000');
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('پیش از آخرین گردش');
    expect((document.getElementById('correction-price-11') as HTMLInputElement).value).toBe('۱۰۰٬۰۰۰');
    expect(within(dialog).queryByRole('button', { name: 'ثبت اصلاح' })).toBeNull();
  });
});
