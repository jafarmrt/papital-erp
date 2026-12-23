import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PurchaseCorrectionPreview, PurchaseCorrectionSheet } from '../../lib/documents/purchaseCorrection';
import type { PurchaseCostRecord, PurchaseCostSheet } from '../../lib/documents/purchaseCost';

const fetchJson = vi.hoisted(() => vi.fn<(url: string, options?: { method?: string; body?: string }) => Promise<unknown>>());
vi.mock('../../api', async () => ({ ...(await vi.importActual<object>('../../api')), fetchJson }));
const granted = vi.hoisted(() => new Set<string>());
vi.mock('../../contexts/AuthContext', () => ({ useHasAnyPermission: (keys: readonly string[]) => keys.some(k => granted.has(k)), useHasPermission: (key: string) => granted.has(key) }));

import { AuditDocumentDetailModal } from '../../components/inventory/InventoryDocumentDetailModals';
import { PurchaseCostsModal } from '../../components/invoices/correction/PurchaseCostsModal';

const freight: PurchaseCostRecord = {
  id: 5, title: 'کرایهٔ حمل', partyId: 31, partyName: 'باربری نمونه', amount: 4_000_000, currency: 'IRR', exchangeRate: 1, goodsRial: 4_000_000, basis: 'value', date: '2026-12-01',
  note: 'بارنامهٔ ۱۲', voucherNumber: 88, voucherStatus: 'draft', createdByName: 'ali', canceled: false, canceledDate: null, canceledReason: null, canceledByName: null, cancelVoucherNumber: null,
};
let sheet: PurchaseCostSheet;
const preview: PurchaseCorrectionPreview = {
  amount: 4_000_000, currency: 'IRR', goodsRial: 4_000_000, stockRial: 3_400_000, donatedRial: 0, foundRial: 0, used: [{ title: 'بهای تمام‌شدهٔ فروش', amount: 600_000 }],
  items: [{ itemId: 1, itemName: 'صدف', unit: 'عدد', stockQuantity: 8, averageBefore: 3_000_000, averageAfter: 3_300_000 }],
};
const parties = [{ id: 31, name: 'باربری نمونه', partyType: 'supplier' }, { id: 32, name: 'مشتری نمونه', partyType: 'customer' }];
const posts = () => fetchJson.mock.calls.filter(([, options]) => options?.method === 'POST').map(([url, options]) => ({ url, body: JSON.parse(options?.body ?? '{}') as Record<string, unknown> }));
const wrap = (window: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{window}</QueryClientProvider>);

beforeEach(() => {
  granted.clear();
  granted.add('accounting.purchase_correction');
  sheet = { documentId: 7, refNumber: 'R-7', version: 3, commonUnit: 'عدد', pricedLines: 2, earliestDate: '2026-12-01', costs: [] };
  fetchJson.mockReset();
  fetchJson.mockImplementation(async (url, options) => (url.endsWith('/preview') ? preview : options?.method === 'POST' ? { costId: 6 } : url.endsWith('/purchase-costs') ? sheet : url.includes('/customers/options') ? parties : []));
});
afterEach(cleanup);

describe('the purchase costs window', () => {
  const open = async () => {
    wrap(<PurchaseCostsModal document={{ id: 7, ref_number: 'R-7' }} onClose={() => {}} />);
    const dialog = await screen.findByRole('dialog', { name: /هزینه‌های خرید سند/ });
    await within(dialog).findByText(/کرایهٔ حمل، تخلیه یا هزینهٔ دیگری/);
    return dialog;
  };

  it('asks for what is missing, shows what the cost changes and then records it', async () => {
    const dialog = await open();
    const submit = async () => fireEvent.click(await within(dialog).findByRole('button', { name: 'نشان بده چه می‌شود' }));
    await submit();
    expect((await within(dialog).findByRole('alert')).textContent).toContain('برای چه بوده است');
    fireEvent.change(within(dialog).getByLabelText(/برای چه بوده است/), { target: { value: 'کرایهٔ حمل' } });
    await submit();
    expect((await within(dialog).findByRole('alert')).textContent).toContain('به چه کسی بدهکارید');
    fireEvent.click(within(dialog).getByLabelText(/به چه کسی بدهکارید/));
    fireEvent.click(await screen.findByText(/باربری نمونه/));
    expect(screen.queryByText(/مشتری نمونه/)).toBeNull();
    await submit();
    expect((await within(dialog).findByRole('alert')).textContent).toContain('مبلغ هزینه');
    fireEvent.change(within(dialog).getByLabelText(/^مبلغ/), { target: { value: '4000000' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'به نسبت مقدار ردیف‌ها' }));
    expect(posts()).toEqual([]);
    const asked = within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' });
    await submit();
    const effect = await within(dialog).findByRole('region', { name: 'اثر این اصلاح' });
    // the key that asked for the preview does not record it
    expect(asked.isConnected).toBe(false);
    expect(effect.textContent).toContain('این هزینه چه چیزی را عوض می‌کند');
    expect(effect.textContent).toContain('طلب «باربری نمونه» ۴٬۰۰۰٬۰۰۰ ریال زیاد می‌شود');
    fireEvent.click(within(dialog).getByRole('button', { name: 'ثبت هزینه' }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts().map(p => p.url)).toEqual(['/documents/7/purchase-costs/preview', '/documents/7/purchase-costs']);
    expect(posts()[1].body).toMatchObject({ version: 3, title: 'کرایهٔ حمل', partyId: 31, amount: 4_000_000, currency: 'IRR', basis: 'quantity' });
    // the next cost starts empty
    await waitFor(() => expect((within(dialog).getByLabelText(/برای چه بوده است/) as HTMLInputElement).value).toBe(''));
  });

  it('takes a cost back with a reason', async () => {
    sheet = { ...sheet, costs: [freight, { ...freight, id: 4, title: 'تخلیه', canceled: true, canceledDate: '2026-12-02', canceledReason: 'دوباره ثبت شده بود' }] };
    const dialog = await open();
    expect(within(dialog).getByRole('region', { name: 'هزینه‌های ثبت‌شده' }).textContent).toContain('دوباره ثبت شده بود');
    expect(within(dialog).queryByRole('button', { name: /لغو این هزینه\s*تخلیه/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: /لغو این هزینه\s*کرایهٔ حمل/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'بله، لغو شود' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('دلیل لغو');
    fireEvent.change(within(dialog).getByLabelText(/دلیل لغو/), { target: { value: 'مال سند دیگری بود' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'بله، لغو شود' }));
    await waitFor(() => expect(posts()).toEqual([{ url: '/documents/7/purchase-costs/5/cancel', body: { version: 3, reason: 'مال سند دیگری بود' } }]));
  });

  it('keeps a cost that is being written when another one is taken back, and asks for its preview again', async () => {
    sheet = { ...sheet, costs: [freight] };
    const dialog = await open();
    fireEvent.change(within(dialog).getByLabelText(/برای چه بوده است/), { target: { value: 'کرایهٔ درست' } });
    fireEvent.click(within(dialog).getByLabelText(/به چه کسی بدهکارید/));
    fireEvent.click(await screen.findByText(/باربری نمونه، |^باربری نمونه/));
    fireEvent.change(within(dialog).getByLabelText(/^مبلغ/), { target: { value: '3000000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    await within(dialog).findByRole('button', { name: 'ثبت هزینه' });
    fireEvent.click(within(dialog).getByRole('button', { name: /لغو این هزینه/ }));
    fireEvent.change(within(dialog).getByLabelText(/دلیل لغو/), { target: { value: 'مبلغش اشتباه بود' } });
    sheet = { ...sheet, version: 4, costs: [{ ...freight, canceled: true, canceledDate: '2026-12-02', canceledReason: 'مبلغش اشتباه بود', canceledByName: 'کاربر نمونه', cancelVoucherNumber: 88 }] };
    fireEvent.click(within(dialog).getByRole('button', { name: 'بله، لغو شود' }));
    await waitFor(() => expect(within(dialog).getByRole('region', { name: 'هزینه‌های ثبت‌شده' }).textContent).toContain('سند حسابداری ۸۸'));
    expect((within(dialog).getByLabelText(/برای چه بوده است/) as HTMLInputElement).value).toBe('کرایهٔ درست');
    expect(within(dialog).queryByRole('button', { name: 'ثبت هزینه' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'ثبت هزینه' }));
    await waitFor(() => expect(posts().at(-1)).toMatchObject({ url: '/documents/7/purchase-costs', body: { version: 4, title: 'کرایهٔ درست', amount: 3_000_000 } }));
  });

  it('spreads by quantity only over one unit, and asks for prices first when no line has one', async () => {
    sheet = { ...sheet, commonUnit: null };
    const dialog = await open();
    expect((within(dialog).getByRole('radio', { name: 'به نسبت مقدار ردیف‌ها' }) as HTMLInputElement).disabled).toBe(true);
    cleanup();
    sheet = { ...sheet, pricedLines: 0 };
    const empty = await open();
    expect(empty.textContent).toContain('هیچ ردیف این سند قیمت ندارد');
    expect(within(empty).queryByRole('button', { name: 'نشان بده چه می‌شود' })).toBeNull();
  });
});

describe('the cost of goods a stock count found', () => {
  const count = (quantity: number, system_stock: number) => ({ id: 9, ref_number: 'C-9', date: '2026-12-01', items: [{ code: 'A-1', name: 'صدف', unit: 'عدد', quantity, system_stock }] });
  const found: PurchaseCorrectionSheet = {
    documentId: 9, refNumber: 'C-9', isCount: true, date: '2026-12-01', partyName: '', currency: 'IRR', exchangeRate: 1, version: 1, corrections: [],
    lines: [{ documentItemId: 21, itemId: 1, itemCode: 'A-1', itemName: 'صدف', unit: 'عدد', quantity: 10, issuedUnitPrice: 0, issuedDiscount: 0, unitPrice: 0, discount: 0, donated: false, earliestDate: '2026-12-01' }],
  };
  const OPEN = { name: 'بهای کالای پیداشده' };

  it('is offered on a count with a surplus, to a user with the permission', () => {
    wrap(<AuditDocumentDetailModal doc={count(10, 0)} loading={false} onClose={() => {}} />);
    expect(screen.queryByRole('button', OPEN)).not.toBeNull();
    cleanup();
    wrap(<AuditDocumentDetailModal doc={count(3, 5)} loading={false} onClose={() => {}} />);
    expect(screen.queryByRole('button', OPEN)).toBeNull();
    cleanup();
    granted.clear();
    wrap(<AuditDocumentDetailModal doc={count(10, 0)} loading={false} onClose={() => {}} />);
    expect(screen.queryByRole('button', OPEN)).toBeNull();
  });

  it('asks only for the cost of each unit', async () => {
    fetchJson.mockImplementation(async (url, options) => (url.endsWith('/preview')
      ? { ...preview, amount: 0, foundRial: 800_000, used: [] } : options?.method === 'POST' ? { correctionId: 1 } : found));
    wrap(<AuditDocumentDetailModal doc={count(10, 0)} loading={false} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', OPEN));
    const dialog = await screen.findByRole('dialog', { name: /بهای کالای پیداشده در شمارش/ });
    const field = await within(dialog).findByLabelText(/بهای هر واحد/);
    expect(within(dialog).queryByLabelText(/تخفیف/)).toBeNull();
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    fireEvent.change(field, { target: { value: '80000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'نشان بده چه می‌شود' }));
    const effect = await within(dialog).findByRole('region', { name: 'اثر این اصلاح' });
    expect(effect.textContent).toContain('«کسری و اضافات انبار» ۸۰۰٬۰۰۰ ریال زیاد می‌شود');
    expect(effect.textContent).not.toContain('تأمین‌کننده');
    fireEvent.change(within(dialog).getByLabelText(/دلیل اصلاح/), { target: { value: 'برآورد از بازار' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'ثبت اصلاح' }));
    await waitFor(() => expect(posts().map(p => p.url)).toEqual(['/documents/9/price-corrections/preview', '/documents/9/price-corrections']));
    expect(posts()[1].body).toMatchObject({ version: 1, lines: [{ documentItemId: 21, unitPrice: 80_000, discount: 0, donated: false }] });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /بهای کالای پیداشده در شمارش/ })).toBeNull());
  });
});
