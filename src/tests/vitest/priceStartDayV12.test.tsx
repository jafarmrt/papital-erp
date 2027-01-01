import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { rialDisplayOf } from '../../lib/rialDisplay';

const { fetchJson, toasts, confirmed, rereads } = vi.hoisted(() => ({
  fetchJson: vi.fn(), toasts: { success: vi.fn(), error: vi.fn() }, confirmed: { answer: true }, rereads: { fail: false },
}));
vi.mock('../../api', () => ({ fetchJson, isAbortError: () => false }));
vi.mock('react-hot-toast', () => ({ toast: toasts, default: toasts }));
vi.mock('../../components/ConfirmDialogHost', () => ({ confirmAction: () => Promise.resolve(confirmed.answer) }));
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: () => true, useAuth: () => ({ userPermissions: { permissions: [], isAdmin: true } }) }));
vi.mock('../../SearchContext', () => ({ useSearch: () => ({ searchQuery: '', debouncedSearchQuery: '', setSearchQuery: () => undefined }) }));
vi.mock('../../hooks/useAppCurrency', () => ({ useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') }));
// the calendar itself is tested elsewhere; here a day is typed as ISO
vi.mock('../../components/common/JalaliDateInput', () => ({
  JalaliDateInput: ({ id, value, onChange }: { id: string; value: string; onChange: (iso: string) => void }) => <input id={id} value={value} onChange={e => onChange(e.target.value)} />,
}));

import PricingPage from '../../pages/PricingPage';
import { InvoiceLinePicker } from '../../components/invoices/create/InvoiceLinePicker';
import { getTodayIsoDate } from '../../utils';
import { buildQuickPriceUpdates } from '../../lib/items/quickPriceImport';
import { entryInForce, priceInForce, rowPriceStart } from '../../lib/items/priceTimeline';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { priceStartHint, pricesSavedMessage } from '../../lib/items/priceStartMessages';

afterEach(() => { cleanup(); rereads.fail = false; fetchJson.mockReset(); toasts.success.mockReset(); toasts.error.mockReset(); });

const START_CELLS: Array<[unknown, string | null]> = [
  [undefined, ''], ['', ''], [' ', ''], ['۱۴۰۵/۰۷/۰۱', '2026-09-23'], ['1405/7/1', '2026-09-23'], ['2026-09-23', '2026-09-23'], [46288, '2026-09-23'],
    [new Date('2026-09-23T00:00:00Z'), '2026-09-23'], ['1405/13/01', null], ['مهر', null], [1405, null], [0, null],
];

/** v12 (request 25): a sale price with a start day (docs/rules/items-pricing.md «Sale Price by Its Start Day») */
describe('the timeline of a price list', () => {
  const rows = [
    { id: 5, effectiveFrom: '2026-03-01', isRemoval: 0 }, { id: 2, effectiveFrom: '2026-01-01', isRemoval: 0 },
    { id: 7, effectiveFrom: '2026-01-01', isRemoval: 0 }, { id: 6, effectiveFrom: '2026-05-01', isRemoval: 1 },
  ];
  it('the latest start not after the day holds, the last recorded one of a day, and nothing after a removal', () => {
    const on = (day: string) => priceInForce(rows, day)?.id;
    expect([on('2025-12-31'), on('2026-01-01'), on('2026-02-28'), on('2026-03-01'), on('2026-04-30'), on('2026-05-01')]).toEqual([undefined, 7, 7, 5, 5, undefined]);
    expect(entryInForce(rows, '2026-06-01')?.id).toBe(6);
  });

  it.each(START_CELLS)('a start day cell %j reads as %j', (cell, day) => {
    expect(rowPriceStart({ ' از تاریخ ': cell })).toBe(day);
    expect(rowPriceStart({ 'از تاريخ': cell })).toBe(day);
    expect(rowPriceStart({ 'تاریخ شروع': cell })).toBe(day);
  });

  it('a file with both names of the start column: the filled one counts, and two different days are no day', () => {
    const day = '1405/07/01';
    expect([['', day], [day, ' '], [day, '2026-09-23'], [day, '1405/07/02'], ['', '']].map(([a, b]) => rowPriceStart({ 'از تاریخ': a, 'تاریخ شروع': b })))
      .toEqual(['2026-09-23', '2026-09-23', '2026-09-23', null, '']);
  });

  it('the quick import names a date column of another name', () => {
    const row = { 'کد کالا': 'A-1', 'قیمت عمده': 10, 'تاریخ قیمت': '1405/07/01' };
    expect(buildQuickPriceUpdates([row], [{ id: 1, code: 'A-1', name: 'الف' }], ['عمده']).unknownColumns).toEqual(['تاریخ قیمت']);
  });

  it('the quick import dates the prices of a row, and a bad day keeps its row out', () => {
    const items = [{ id: 1, code: 'A-1', name: 'الف' }];
    const result = buildQuickPriceUpdates([
      { 'کد کالا': 'A-1', 'قیمت عمده': 10, 'از تاریخ': '۱۴۰۵/۰۷/۰۱' }, { 'کد کالا': 'A-1', 'قیمت عمده': 11 },
      { 'کد کالا': 'A-1', 'قیمت عمده': 12, 'از تاریخ': 'مهر' }, { 'کد کالا': 'A-1', 'از تاریخ': 'مهر' },
    ], items, ['عمده']);
    expect(result.updates).toEqual([
      { itemId: 1, title: 'عمده', price: '10', currency: 'IRR', effectiveFrom: '2026-09-23' }, { itemId: 1, title: 'عمده', price: '11', currency: 'IRR' },
    ]);
    expect(result.invalidStarts).toHaveLength(1);
    expect(result.unknownColumns).toEqual([]);
  });

  it('says what a start day does', () => {
    expect(priceStartHint('2026-10-01', '2026-10-01')).toBe('');
    expect(priceStartHint('2026-10-02', '2026-10-01')).toContain('در آن روز خودش جاری می‌شود');
    expect(priceStartHint('2026-09-30', '2026-10-01')).toContain('قیمت امروزش عوض نمی‌شود');
    expect(pricesSavedMessage({ count: 2, changed: 2, current: 0 }, '2026-09-30', '2026-10-01')).toContain('قیمت امروز عوض نشد');
    expect(pricesSavedMessage({ count: 2, changed: 2, current: 1 }, '2026-09-30', '2026-10-01')).toContain('قیمت امروز ۱ فهرست عوض شد');
    expect(pricesSavedMessage({ count: 1, changed: 0, current: 0 }, '2026-09-30', '2026-10-01')).toContain('چیزی عوض نشد');
  });

  it('only the timeline reads item_prices, so no reader takes a coming price for the current one', () => {
    const allowed = ['src/services/items/itemPriceTimeline.ts'];
    const files = (readdirSync('src', { recursive: true }) as string[]).map(f => path.posix.join('src', f.split(path.sep).join('/')))
      .filter(f => /\.tsx?$/.test(f) && !f.startsWith('src/tests/') && !allowed.includes(f));
    const readers = files.filter(f => /(?:from|[jJ]oin)\(\s*itemPrices\b|\b(?:FROM|JOIN)\s+(?:item_prices\b|\$\{itemPrices\})/.test(readFileSync(f, 'utf8')));
    expect(readers).toEqual([]);
  });
});

const PRICE = { id: 1, itemId: 11, title: 'عمده', price: 1000, currency: 'IRR', effectiveFrom: '2026-01-01', isRemoval: 0 };
const PAGE = {
  data: [{ id: 11, type: 'product', code: 'P-11', name: 'گردنبند', category: 'گردنبند', unit: 'عدد', current_stock: 1, weighted_average_cost: 100 }],
  prices: { 11: [PRICE] }, upcoming: { 11: [{ ...PRICE, id: 2, price: 7000, effectiveFrom: '2099-03-21' }] }, strategies: ['عمده'], total: 1, page: 1, limit: 50, totalPages: 1,
};
const HISTORY = [
  { ...PRICE, id: 2, price: 7000, effectiveFrom: '2099-03-21', reason: null, createdAt: '2026-01-02T08:00:00Z', status: 'upcoming' },
  { ...PRICE, reason: 'شروع سال', createdAt: '2026-01-01T08:00:00Z', status: 'current' },
  { ...PRICE, id: 3, price: 900, reason: null, createdAt: '2026-01-01T07:00:00Z', status: 'replaced' },
];

/** what the invoice form keeps of an item's prices for a day */
const INVOICE_PRICES = [...QUERY_KEYS.prices.all, 11, '2026-09-23'];

async function openPage(answer: object = { success: true, count: 1, changed: 1, current: 0 }) {
  const posts: Array<{ url: string; body: unknown }> = [];
  fetchJson.mockImplementation((url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'POST') {
      posts.push({ url, body: JSON.parse(init.body ?? '{}') });
      return Promise.resolve(answer);
    }
    if (url.startsWith('/items/pricing-page?')) return Promise.resolve(PAGE);
    if (url.endsWith('/prices/history')) return Promise.resolve(HISTORY);
    if (url === '/items/11/prices') return rereads.fail ? Promise.reject(new Error('offline')) : Promise.resolve([PRICE]);
    return Promise.resolve([]);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(INVOICE_PRICES, [PRICE]);
  render(<QueryClientProvider client={client}><MemoryRouter><PricingPage /></MemoryRouter></QueryClientProvider>);
  const invoiceStale = () => client.getQueryState(INVOICE_PRICES)?.isInvalidated;
  const field = await screen.findByPlaceholderText('مبلغ') as HTMLInputElement;
  return { posts, invoiceStale, field: () => screen.getByPlaceholderText('مبلغ') as HTMLInputElement, edit: (v: string) => fireEvent.change(field, { target: { value: v } }) };
}

describe('the pricing page', () => {
  it('shows a coming price beside the current one', async () => {
    const { field } = await openPage();
    expect(field().value).toBe('۱٬۰۰۰');
    expect(screen.getByRole('list', { name: 'قیمت‌های آیندهٔ «عمده»' }).textContent).toMatch(/از ۱۴۷۸\/۰۱\/۰۲: ۷٬۰۰۰ ریال/);
  });

  it('asks the start day and the reason; today is sent as no day', async () => {
    const { posts, edit, invoiceStale } = await openPage();
    expect(invoiceStale()).toBe(false);
    edit('2000');
    fireEvent.click(screen.getByRole('button', { name: /ذخیره تغییرات این کالا/ }));
    expect((screen.getByLabelText('از تاریخ') as HTMLInputElement).value).toBe(getTodayIsoDate());
    fireEvent.click(screen.getByRole('button', { name: 'ثبت قیمت' }));
    await waitFor(() => expect(posts).toEqual([{ url: '/items/prices/batch-update', body: { updates: [{ itemId: 11, title: 'عمده', price: '2000', currency: 'IRR' }] } }]));
    await waitFor(() => expect(screen.queryByLabelText('از تاریخ')).toBeNull());
    expect(toasts.success).toHaveBeenCalledWith('قیمت‌های این کالا با موفقیت ذخیره شدند.');
    expect(invoiceStale()).toBe(true);
  });

  it('a past price goes with its day and reason, and the field shows the current one price again', async () => {
    const { posts, edit, field } = await openPage();
    edit('500');
    fireEvent.click(screen.getByRole('button', { name: /ذخیره یکجای ۱ تغییر/ }));
    fireEvent.change(screen.getByLabelText('از تاریخ'), { target: { value: '' } });
    expect((screen.getByRole('button', { name: 'ثبت قیمت' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('از تاریخ'), { target: { value: '2025-10-01' } });
    fireEvent.change(screen.getByLabelText('دلیل تغییر (اختیاری)'), { target: { value: ' ورود گذشته ' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت قیمت' }));
    await waitFor(() => expect(posts[0]?.body).toEqual({ updates: [{ itemId: 11, title: 'عمده', price: '500', currency: 'IRR', effectiveFrom: '2025-10-01', reason: 'ورود گذشته' }] }));
    await waitFor(() => expect(field().value).toBe('۱٬۰۰۰'));
    expect(toasts.success.mock.calls[0][0]).toContain('قیمت امروز عوض نشد');
  });

  it('the history shows start day, registration, reason and state; only open prices are corrected or withdrawn', async () => {
    const { posts } = await openPage({ success: true });
    fireEvent.click(screen.getByRole('button', { name: /تاریخچه/ }));
    await screen.findByText('دلیل: شروع سال');
    const rows = screen.getAllByRole('listitem').filter(li => li.textContent?.includes('زمان ثبت'));
    expect(rows.map(r => /جاری می‌شود|قیمت جاری|همان روز ثبت شد/.exec(r.textContent ?? '')?.[0])).toEqual(['جاری می‌شود', 'قیمت جاری', 'همان روز ثبت شد']);
    expect(rows[1].textContent).toContain('دلیل: شروع سال');
    expect(rows.map(r => r.querySelectorAll('button').length)).toEqual([2, 2, 0]);

    fireEvent.click(screen.getAllByRole('button', { name: 'اصلاح تاریخ شروع' })[1]);
    fireEvent.change(screen.getByLabelText('تاریخ شروع درست'), { target: { value: '2025-09-23' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت تاریخ' }));
    await waitFor(() => expect(posts).toEqual([{ url: '/items/11/prices/1/start-day', body: { effectiveFrom: '2025-09-23' } }]));
    await waitFor(() => expect(screen.queryByLabelText('تاریخ شروع درست')).toBeNull());

    confirmed.answer = false;
    fireEvent.click(screen.getAllByRole('button', { name: 'برداشتن' })[0]);
    await Promise.resolve();
    expect(posts).toHaveLength(1);
    confirmed.answer = true;
    fireEvent.click(screen.getAllByRole('button', { name: 'برداشتن' })[0]);
    await waitFor(() => expect(posts[1]?.url).toBe('/items/11/prices/2/withdraw'));
  });

  it('a correction says when it changed the price of today, and a failed reading after it is not a failed correction', async () => {
    const { posts } = await openPage({ success: true, currentChanged: true });
    fireEvent.click(screen.getByRole('button', { name: /تاریخچه/ }));
    await screen.findByText('دلیل: شروع سال');
    rereads.fail = true;
    fireEvent.click(screen.getAllByRole('button', { name: 'اصلاح تاریخ شروع' })[1]);
    fireEvent.change(screen.getByLabelText('تاریخ شروع درست'), { target: { value: '2025-09-23' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت تاریخ' }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledTimes(1));
    expect(toasts.error.mock.calls[0][0]).toContain('تغییر ثبت شد');
    expect(toasts.success.mock.calls[0][0]).toBe('تاریخ شروع قیمت اصلاح شد؛ قیمت امروز «عمده» هم عوض شد.');
    await waitFor(() => expect(screen.queryByLabelText('تاریخ شروع درست')).toBeNull());
    expect(posts).toHaveLength(1);
  });
});

describe('the invoice line', () => {
  it('says when the list had no price on the day of the document and offers the current one with its day', () => {
    const nothing = () => undefined;
    const picker = (forDay: boolean) => (
      <QueryClientProvider client={new QueryClient()}>
        <InvoiceLinePicker location="main" status="proforma" editingDocId={null} warehouses={[]} currency="IRR" selectedItem="5" onItemSelect={nothing} date="2026-09-23"
          prices={[{ id: 1, item_id: 5, title: 'عمده', price: 1000, currency: 'IRR', effectiveFrom: '2026-10-23', forDay }]} quantity={1} onQuantityChange={nothing}
          unitPrice={77} onUnitPriceChange={nothing} discount={0} onDiscountChange={nothing} discountKind="amount" onDiscountKindChange={nothing} invoicePercent={null} onAdd={nothing} />
      </QueryClientProvider>
    );
    const { rerender } = render(picker(false));
    expect(screen.getByRole('option', { name: 'عمده - ۱٬۰۰۰ ریال (قیمت جاری، از ۱۴۰۵/۰۸/۰۱)' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('برای ۱۴۰۵/۰۷/۰۱ در «عمده» قیمتی ثبت نشده است');
    rerender(picker(true));
    expect(screen.getByRole('option', { name: 'عمده - ۱٬۰۰۰ ریال' })).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
