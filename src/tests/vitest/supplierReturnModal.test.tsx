import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PurchaseReturnSheet } from '../../lib/documents/purchaseReturn';
import { UNSAVED_FORM_CLOSE, UNSAVED_FORM_STAY } from '../../hooks/useAskBeforeClose';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';

const fetchJson = vi.hoisted(() => vi.fn<(url: string, options?: { method?: string; body?: string }) => Promise<unknown>>());
vi.mock('../../api', async () => ({ ...(await vi.importActual<object>('../../api')), fetchJson }));
const granted = vi.hoisted(() => new Set<string>());
vi.mock('../../contexts/AuthContext', () => ({
  useHasAnyPermission: (keys: readonly string[]) => keys.some(k => granted.has(k)),
  useHasPermission: (key: string) => granted.has(key),
}));

import { ConfirmDialogHost } from '../../components/ConfirmDialogHost';
import { InvoiceDetailsModal } from '../../components/invoices/list/InvoiceDetailsModal';

const sheet: PurchaseReturnSheet = {
  documentId: 7, refNumber: 'R-7', date: '2026-11-01', partyName: 'بازرگانی نمونه', currency: 'IRR', exchangeRate: 1, hasSupplier: true, payable: 3_000_000,
  goods: [
    { itemId: 1, itemCode: 'A-1', itemName: 'صدف', unit: 'عدد', received: 10, returned: 2, unitPrice: 1_000_000, places: [{ code: 'main', name: 'انبار اصلی', quantity: 5 }, { code: 'shop', name: 'فروشگاه', quantity: 9 }] },
    { itemId: 2, itemCode: 'A-2', itemName: 'مهره', unit: 'عدد', received: 5, returned: 0, unitPrice: 200_000, places: [] },
    { itemId: 3, itemCode: 'A-3', itemName: 'بند', unit: 'متر', received: 4, returned: 4, unitPrice: 50_000, places: [{ code: 'main', name: 'انبار اصلی', quantity: 6 }] },
  ],
  unpriced: [{ itemId: 4, itemName: 'سنگ هدیه', donated: true }],
  returns: [{ id: 21, refNumber: '3', date: '2026-11-03', amount: 2_200_000 }],
};
const doc = (more: Partial<InvoiceListDocument> = {}) => ({
  id: 7, type: 'receipt', ref_number: 'R-7', date: '2026-11-01', user: 'ali', status: 'final', currency: 'IRR', payableAmount: 11_200_000, version: 3, ...more,
}) as unknown as InvoiceListDocument;

const reload = vi.fn();
const show = (document: InvoiceListDocument) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <InvoiceDetailsModal selectedDocDetails={document} setSelectedDocDetails={() => {}} setSettlementDoc={() => {}} printFromDetails={() => {}} loadData={() => {}} reload={reload} canSettle={false} />
    <ConfirmDialogHost />
  </QueryClientProvider>,
);
const MENU = { name: 'کارهای بیشتر این خرید' };
const OPEN = { name: 'برگشت به تأمین‌کننده' };
const posts = () => fetchJson.mock.calls.filter(([, options]) => options?.method === 'POST').map(([url, options]) => ({ url, body: JSON.parse(options?.body ?? '{}') as Record<string, unknown> }));

const DIALOG = /برگشت به تأمین‌کننده از سند/;

async function openWindow(shown?: string) {
  show(doc());
  fireEvent.click(screen.getByRole('button', MENU));
  fireEvent.click(screen.getByRole('button', OPEN));
  const dialog = await screen.findByRole('dialog', { name: DIALOG });
  await waitFor(() => (shown ? expect(dialog.textContent).toContain(shown) : expect(document.getElementById('return-quantity-1')).not.toBeNull()));
  return dialog;
}
const typeQuantity = (text: string) => fireEvent.change(document.getElementById('return-quantity-1') as HTMLInputElement, { target: { value: text } });
const send = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: 'ثبت برگشت' }));

describe('the window of goods that go back to the supplier', () => {
  beforeEach(() => {
    granted.clear();
    granted.add('warehouse.out');
    reload.mockReset();
    fetchJson.mockReset();
    fetchJson.mockImplementation(async (url, options) => (options?.method === 'POST' ? { success: true, docId: 30, refNumber: '4' } : url.endsWith('/purchase-return') ? sheet : []));
  });
  afterEach(cleanup);

  it('is offered on a final receipt or purchase to a user who records goods leaving the stock', () => {
    for (const [document, permission, offered] of [
      [doc(), 'warehouse.out', true], [doc({ type: 'purchase' }), 'warehouse.out', true], [doc(), 'accounting.purchase_correction', false],
    ] as const) {
      cleanup();
      granted.clear();
      granted.add(permission);
      show(document);
      fireEvent.click(screen.getByRole('button', MENU));
      expect(screen.queryByRole('button', OPEN) !== null).toBe(offered);
    }
    granted.add('warehouse.out');
    for (const document of [doc({ status: 'draft' }), doc({ type: 'invoice' }), doc({ type: 'purchase_return' })]) {
      cleanup();
      show(document);
      expect(screen.queryByRole('button', MENU)).toBeNull();
    }
  });

  it('names what cannot go back and refuses more than is left or than the warehouse holds', async () => {
    const dialog = await openWindow();
    expect(dialog.textContent).toContain('از این کالا در هیچ انباری موجودی نیست.');
    expect(dialog.textContent).toContain('همهٔ این کالا برگشته است.');
    expect(dialog.textContent).toContain('برگشت‌های قبلی این خرید');
    send(dialog);
    expect(within(dialog).getByRole('alert').textContent).toBe('مقدار برگشتی هیچ کالایی را ننوشته‌اید.');
    typeQuantity('6');
    expect(within(dialog).getByRole('alert').textContent).toBe('در این انبار فقط ۵ عدد موجود است.');
    fireEvent.change(document.getElementById('return-place-1') as HTMLSelectElement, { target: { value: 'shop' } });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    typeQuantity('9');
    expect(within(dialog).getByRole('alert').textContent).toBe('از این خرید فقط ۸ عدد مانده که برنگشته است.');
    send(dialog);
    expect(posts()).toEqual([]);
  });

  it('says what the supplier owes and records the return without a price of its own', async () => {
    const dialog = await openWindow();
    typeQuantity('3');
    expect(dialog.textContent).toContain('کم می‌شود.');
    expect(dialog.textContent).not.toContain('از حساب کلی این طرف');
    expect(within(dialog).getByRole('status').textContent).toBe('');
    expect(dialog.textContent).toContain('«سنگ هدیه» اهدایی است و قیمت ندارد');
    fireEvent.click(within(dialog).getByRole('button', { name: 'همهٔ آنچه مانده برمی‌گردد' }));
    expect((document.getElementById('return-quantity-1') as HTMLInputElement).value).toBe('۵');
    expect(dialog.textContent).toContain('از حساب کلی این طرف کم می‌شود');
    // 8 are left and this warehouse holds 5; nothing of the beads is in stock
    expect(within(dialog).getAllByRole('listitem').map(li => li.textContent).filter(text => text?.includes('در این برگشت نیست'))).toEqual([
      'از «صدف» ۳ عدد در این برگشت نیست، چون در انبار انتخاب‌شده نیست. اگر در انبار دیگری است، برای آن انبار یک برگشت دیگر ثبت کنید.',
      'از «مهره» ۵ عدد در این برگشت نیست، چون دیگر در انبار موجود نیست.',
    ]);
    fireEvent.change(within(dialog).getByLabelText('توضیح'), { target: { value: ' رنگ اشتباه ' } });
    send(dialog);
    send(dialog);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    const [post, ...more] = posts();
    expect(more).toEqual([]);
    expect(post.url).toBe('/documents');
    expect(post.body).toMatchObject({ docType: 'purchase_return', status: 'final', refNumber: 'auto', returnOfDocumentId: 7, notes: 'رنگ اشتباه', items: [{ itemId: 1, quantity: '5', location: 'main' }] });
    expect(JSON.stringify(post.body)).not.toMatch(/price|currency|rate/i);
  });

  it('says why nothing can go back, without a form to send', async () => {
    const goods = sheet.goods;
    for (const [answer, texts] of [
      [{ ...sheet, goods: goods.slice(1), unpriced: [] }, ['در هیچ انباری موجودی نیست', 'همهٔ این کالا برگشته است', 'برگشت‌های قبلی این خرید']],
      [{ ...sheet, goods: [], returns: [], unpriced: [{ itemId: 4, itemName: 'سنگ', donated: true }] }, ['خروج آن را با حواله ثبت کنید']],
      [{ ...sheet, goods: [], returns: [], unpriced: [{ itemId: 5, itemName: 'نخ', donated: false }] }, ['اول قیمت آن را با «اصلاح بهای خرید» بنویسید']],
      [{ ...sheet, hasSupplier: false, partyName: '', returns: [] }, ['خروج کالا را با حواله ثبت کنید']],
    ] as const) {
      cleanup();
      fetchJson.mockImplementation(async url => (url.endsWith('/purchase-return') ? answer : []));
      const dialog = await openWindow(answer.hasSupplier ? 'از این خرید چیزی برای برگشت به تأمین‌کننده نمانده است.' : 'این خرید تأمین‌کننده ندارد');
      for (const text of texts) expect(dialog.textContent).toContain(text);
      expect(within(dialog).queryByRole('button', { name: 'ثبت برگشت' })).toBeNull();
      expect(within(dialog).queryByLabelText('تاریخ برگشت')).toBeNull();
      fireEvent.click(within(dialog).getByRole('button', { name: 'بستن' }));
      expect(screen.queryByRole('dialog', { name: DIALOG })).toBeNull();
    }
  });

  it('says that the goods could not be read, and reads them again', async () => {
    let failing = true;
    fetchJson.mockImplementation(async url => {
      if (url.endsWith('/purchase-return') && failing) throw new Error('offline');
      return url.endsWith('/purchase-return') ? sheet : [];
    });
    const dialog = await openWindow('کالاهای سند خوانده نشد');
    expect(within(dialog).queryByRole('button', { name: 'ثبت برگشت' })).toBeNull();
    failing = false;
    fireEvent.click(within(dialog).getByRole('button', { name: /دوباره/ }));
    await waitFor(() => expect(document.getElementById('return-quantity-1')).not.toBeNull());
  });

  it('the settlement card of the receipt says what went back', () => {
    show(doc({ paidAmount: 0, returnedAmount: 2_200_000, remainingAmount: 9_000_000 }));
    expect(screen.getByText('برگشتی:', { exact: false }).textContent).toContain('۲٬۲۰۰٬۰۰۰');
    cleanup();
    show(doc({ paidAmount: 0, returnedAmount: 0, remainingAmount: 11_200_000 }));
    expect(screen.queryByText('برگشتی:', { exact: false })).toBeNull();
  });

  it('asks before it closes over typed quantities, and closes at once when nothing was typed or after the record', async () => {
    const shown = () => screen.queryByRole('dialog', { name: DIALOG });
    const cancel = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: 'انصراف' }));
    cancel(await openWindow());
    expect(shown()).toBeNull();
    cleanup();
    const dialog = await openWindow();
    typeQuantity('3');
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: UNSAVED_FORM_STAY }));
    await waitFor(() => expect(screen.queryByRole('button', { name: UNSAVED_FORM_STAY })).toBeNull());
    expect((document.getElementById('return-quantity-1') as HTMLInputElement).value).toBe('۳');
    cancel(dialog);
    fireEvent.click(await screen.findByRole('button', { name: UNSAVED_FORM_CLOSE }));
    await waitFor(() => expect(shown()).toBeNull());
    cleanup();
    const again = await openWindow();
    typeQuantity('3');
    send(again);
    await waitFor(() => expect(shown()).toBeNull());
    expect(screen.queryByRole('button', { name: UNSAVED_FORM_STAY })).toBeNull();
  });

  it('keeps what was typed when the server refuses', async () => {
    const REFUSAL = 'موجودی کافی نیست.';
    fetchJson.mockImplementation(async (url, options) => {
      if (options?.method === 'POST') throw new Error(REFUSAL);
      return url.endsWith('/purchase-return') ? sheet : [];
    });
    const dialog = await openWindow();
    typeQuantity('3');
    send(dialog);
    await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toContain(REFUSAL));
    expect((document.getElementById('return-quantity-1') as HTMLInputElement).value).toBe('۳');
    expect(reload).not.toHaveBeenCalled();
  });
});
