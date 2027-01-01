import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SalesCorrectionPreview, SalesCorrectionSheet } from '../../lib/documents/salesCorrection';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';

const fetchJson = vi.hoisted(() => vi.fn<(url: string, options?: { method?: string; body?: string }) => Promise<unknown>>());
vi.mock('../../api', async () => ({ ...(await vi.importActual<object>('../../api')), fetchJson }));
const granted = vi.hoisted(() => new Set<string>());
vi.mock('../../contexts/AuthContext', () => ({
  useHasAnyPermission: (keys: readonly string[]) => keys.some(k => granted.has(k)),
  useHasPermission: (key: string) => granted.has(key),
}));

import { InvoiceDetailsModal } from '../../components/invoices/list/InvoiceDetailsModal';
import InvoicePrintView from '../../components/InvoicePrintView';
import { renderWithQuery } from './helpers/queryWrapper';

const sheet: SalesCorrectionSheet = {
  documentId: 7, refNumber: 'S-7', date: '2026-11-01', partyName: 'فروشگاه نمونه', currency: 'IRR', version: 3, earliestDate: '2026-11-01',
  lines: [
    { documentItemId: 11, itemId: 1, itemCode: 'A-1', itemName: 'گردنبند', unit: 'عدد', quantity: 10, returned: 2, sold: 10, issuedUnitPrice: 1_000_000, issuedDiscount: 0, unitPrice: 1_000_000, discount: 0, discountPercent: null },
    { documentItemId: 12, itemId: 2, itemCode: 'A-2', itemName: 'دستبند', unit: 'عدد', quantity: 1, returned: 0, sold: 1, issuedUnitPrice: 500_000, issuedDiscount: 0, unitPrice: 400_000, discount: 0, discountPercent: null },
  ],
  corrections: [{
    id: 4, date: '2026-11-10', reason: 'توافق قبلی', amount: -100_000, vatAmount: 0, voucherId: 9, voucherNumber: 19, voucherStatus: 'draft', createdByName: 'کاربر', createdAt: '2026-11-10T08:00:00Z',
    lines: [{ documentItemId: 12, itemName: 'دستبند', oldUnitPrice: 500_000, oldDiscount: 0, newUnitPrice: 400_000, newDiscount: 0 }],
  }],
};
const REFUSAL = 'تاریخ اصلاح نمی‌تواند پیش از فاکتور باشد.';
const preview: SalesCorrectionPreview = { currency: 'IRR', invoiceBefore: 10_400_000, invoiceAfter: 9_360_000, debtBefore: 0, debtAfter: -1_040_000, vatChange: 0, onAccount: 1_040_000, keptOnInvoice: 0, runningAccount: null };
const doc = (more: Partial<InvoiceListDocument> = {}) => ({
  id: 7, type: 'invoice', ref_number: 'S-7', date: '2026-11-01', user: 'ali', status: 'final', currency: 'IRR', payableAmount: 10_400_000, paidAmount: 0, version: 3, ...more,
}) as unknown as InvoiceListDocument;

const loadData = vi.fn();
const reload = vi.fn();
const show = (document: InvoiceListDocument) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <InvoiceDetailsModal selectedDocDetails={document} setSelectedDocDetails={() => {}} setSettlementDoc={() => {}} printFromDetails={() => {}} loadData={loadData} reload={reload} canSettle={false} />
  </QueryClientProvider>,
);
const MENU = { name: /کارهای بیشتر این/ };
const OPEN = { name: 'اصلاح قیمت فروش' };
const posts = () => fetchJson.mock.calls.filter(([, options]) => options?.method === 'POST').map(([url, options]) => ({ url, body: JSON.parse(options?.body ?? '{}') as Record<string, unknown> }));
const field = (id: string) => document.getElementById(id) as HTMLInputElement;

async function openWindow() {
  show(doc());
  fireEvent.click(screen.getByRole('button', MENU));
  fireEvent.click(screen.getByRole('button', OPEN));
  const dialog = await screen.findByRole('dialog', { name: /اصلاح قیمت فروش فاکتور/ });
  await waitFor(() => expect(field('sales-correction-price-11')).not.toBeNull());
  return dialog;
}

describe('the sales price correction window', () => {
  beforeEach(() => {
    granted.clear();
    granted.add('accounting.sales_correction');
    loadData.mockReset();
    reload.mockReset();
    fetchJson.mockReset();
    fetchJson.mockImplementation(async (url, options) => (url.endsWith('/preview') ? preview : options?.method === 'POST' ? { correctionId: 1 } : url.endsWith('/sales-corrections') ? sheet : []));
  });
  afterEach(cleanup);

  it('is offered on a final sales invoice only, to a user with its permission', () => {
    show(doc());
    fireEvent.click(screen.getByRole('button', MENU));
    expect(screen.queryByRole('button', OPEN)).not.toBeNull();
    for (const [document, permitted] of [[doc({ status: 'draft' }), true], [doc({ type: 'receipt' }), true], [doc(), false]] as const) {
      cleanup();
      granted.clear();
      granted.add(permitted ? 'accounting.sales_correction' : 'accounting.purchase_correction');
      show(document);
      const menu = screen.queryByRole('button', MENU);
      if (menu) fireEvent.click(menu);
      expect(screen.queryByRole('button', OPEN)).toBeNull();
    }
  });

  it('shows the debt before and after one discount percent for every line, and records it with a reason', async () => {
    const dialog = await openWindow();
    expect(dialog.textContent).toContain('۲ عدد از این کالا برگشته است');
    expect(dialog.textContent).toContain('قیمت اول فاکتور: ۵۰۰٬۰۰۰ ریال');
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('هیچ قیمتی عوض نشده');
    expect(posts()).toEqual([]);

    fireEvent.change(within(dialog).getByLabelText('درصد تخفیف'), { target: { value: '10' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /اعمال.*درصد تخفیف/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    const effect = await within(dialog).findByRole('region', { name: 'اثر این اصلاح' });
    expect(effect.textContent).toContain('مبلغ فاکتور از ۱۰٬۴۰۰٬۰۰۰ ریال به ۹٬۳۶۰٬۰۰۰ ریال می‌رسد');
    expect(effect.textContent).toContain('حساب «فروشگاه نمونه» الان بی‌حساب است و بعد از اصلاح ۱٬۰۴۰٬۰۰۰ ریال بستانکار می‌شود');
    expect(effect.textContent).toContain('علی‌الحساب او می‌ماند');

    fireEvent.click(within(dialog).getByRole('button', { name: 'ثبت اصلاح' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('دلیل اصلاح');
    fireEvent.change(within(dialog).getByLabelText(/دلیل اصلاح/), { target: { value: 'تخفیف توافقی' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'ثبت اصلاح' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(loadData).toHaveBeenCalledTimes(1);
    const sent = posts();
    expect(sent.map(p => p.url)).toEqual(['/documents/7/sales-corrections/preview', '/documents/7/sales-corrections']);
    expect(sent[1].body).toMatchObject({ version: 3, reason: 'تخفیف توافقی', lines: [{ documentItemId: 11, unitPrice: 1_000_000, discount: 1_000_000 }, { documentItemId: 12, unitPrice: 400_000, discount: 40_000 }] });
    expect(screen.queryByRole('dialog', { name: /اصلاح قیمت فروش فاکتور/ })).toBeNull();
  });

  it('asks for the preview again after another price, and offers the first prices of the invoice', async () => {
    const dialog = await openWindow();
    fireEvent.change(within(dialog).getByLabelText('ضریب قیمت'), { target: { value: '0' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /اعمال.*ضریب قیمت/ }));
    expect(within(dialog).getByRole('alert').textContent).toContain('بیشتر از صفر');
    fireEvent.click(within(dialog).getByRole('button', { name: 'برگرداندن قیمت‌ها به قیمت اول فاکتور' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    await within(dialog).findByRole('button', { name: 'ثبت اصلاح' });
    expect(posts()[0].body).toMatchObject({ lines: [{ documentItemId: 12, unitPrice: 500_000, discount: 0 }] });
    fireEvent.change(field('sales-correction-price-11'), { target: { value: '900000' } });
    expect(within(dialog).queryByRole('button', { name: 'ثبت اصلاح' })).toBeNull();
  });

  it('shows a refusal of the server and keeps what was typed', async () => {
    const dialog = await openWindow();
    fetchJson.mockImplementation(async () => { throw new Error(REFUSAL); });
    fireEvent.change(field('sales-correction-price-11'), { target: { value: '900000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('پیش از فاکتور');
    expect(field('sales-correction-price-11').value).toBe('۹۰۰٬۰۰۰');
  });
});

describe('the print of a corrected invoice', () => {
  afterEach(cleanup);
  it('carries the new prices and the day of the correction', () => {
    const { container } = renderWithQuery(<InvoicePrintView printedDoc={{
      id: 7, type: 'invoice', status: 'final', currency: 'IRR', ref_number: 'S-7', date: '2026-11-01', vatAmount: 0, payableAmount: 90_000,
      items: [{ id: 11, name: 'گردنبند', quantity: 1, unit_price: 100_000, discount: 0, corrected: { unitPrice: 90_000, discount: 0, returnUnitPrice: 90_000 } }],
      salesCorrection: { date: '2026-12-01', vatAmount: 0 },
    }} />);
    expect(container.textContent).toContain('قیمت‌های این فاکتور در تاریخ ۱۴۰۵/۰۹/۱۰ اصلاح شده است.');
    expect(container.textContent).toContain('۹۰٬۰۰۰');
    expect(container.textContent).not.toContain('۱۰۰٬۰۰۰');
  });
});
