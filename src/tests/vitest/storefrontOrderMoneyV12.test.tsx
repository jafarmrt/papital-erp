// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { AdminOrderDetail, AdminReceipt } from '../../lib/storefront/storefrontOrderContracts';
import { FOLLOW_UP_DAY_FIELDS, followUpDaysError, type ReceiptWarning } from '../../lib/storefront/storefrontOrderFollowUp';

// v12: a site order whose money is out of step with it: the warnings of a receipt and the reason they ask for, a payment
// that came after the order ended, the money owed back, and the question a cancel asks first
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'RIAL', useRialDisplay: () => rialDisplayOf('RIAL') };
});
const fetchJson = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...args), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});

const { StorefrontOrderDetail } = await import('../../components/storefront/StorefrontOrderDetail');

const PAYABLE = '13000000';
const receipt = (warnings: ReceiptWarning[] = [], over: Partial<AdminReceipt> = {}): AdminReceipt => ({
  id: 1, reference: 'REF1', paidAt: '2026-11-30T08:00:00Z', transferKind: 'card', transferKindTitle: 'کارت‌به‌کارت', cardLast4: '1234', amount: PAYABLE,
  status: 'pending', statusTitle: 'در انتظار بررسی', rejectReason: '', createdAt: '2026-11-30T08:01:00Z', hasImage: false, reviewedBy: '', reviewedAt: null,
  treasuryTransactionId: null, warnings, reviewNote: '', ...over,
});
const NO_ACTIONS: AdminOrderDetail['actions'] = { confirm: false, reject: false, cancel: false, approveOnAccount: false, fulfil: null, latePayment: false, refund: false };
const order = (over: Partial<AdminOrderDetail>, actions: Partial<AdminOrderDetail['actions']>): AdminOrderDetail => ({
  number: '100200', status: 'payment_submitted', statusTitle: 'در انتظار تأیید پرداخت', createdAt: '2026-11-30T07:00:00Z', payBefore: null,
  recipient: { name: 'گیرنده', phone: '09120000000', province: 'تهران', city: 'تهران', address: 'نشانی', postalCode: '1234567890' },
  orderedBy: { name: 'گیرنده', phone: '09120000000', email: '' }, gift: null, note: '',
  shipping: { code: 'post', title: 'پست', kind: 'cost', amount: '500000' }, lines: [], itemsAmount: '12500000', saleAmount: '0', payableAmount: PAYABLE,
  payableToman: '1300000', pendingAmount: PAYABLE, remainingAmount: '0', remainingToman: '0', trackingCode: '', cancelReason: null, cancelReasonTitle: '',
  paymentMethod: 'card', paymentMethodTitle: 'کارت‌به‌کارت', wholesale: false, discount: null, id: 7, version: 4, customerId: 3, documentId: 9, documentRef: 'PF-9',
  documentStatus: 'proforma', receipts: [receipt()], updatedBy: '', buyer: null, group: null, refund: null, ...over, actions: { ...NO_ACTIONS, ...actions },
});
const LATE: Partial<AdminOrderDetail> = { status: 'cancelled', statusTitle: 'لغوشده', cancelReason: 'expired', cancelReasonTitle: 'مهلت پرداخت گذشت', documentStatus: 'voided' };
const REFUND: NonNullable<AdminOrderDetail['refund']> = {
  amount: PAYABLE, status: 'open', statusTitle: 'برگشت پول مانده', dueAt: '2026-12-03T08:00:00Z', note: '', createdBy: 'admin', createdAt: '2026-12-01T08:00:00Z',
  closedBy: '', closedAt: null, treasuryNumber: '',
};

const show = (detail: AdminOrderDetail, canManage = true) => {
  fetchJson.mockImplementation(async () => ({ data: detail }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<MemoryRouter><QueryClientProvider client={client}><StorefrontOrderDetail id={7} canManage={canManage} onClose={() => {}} /></QueryClientProvider></MemoryRouter>);
};
const button = (name: string | RegExp) => screen.findByRole('button', { name }) as Promise<HTMLButtonElement>;
const sentTo = async (action: string) => {
  const url = `/storefront/orders/7/${action}`;
  await waitFor(() => expect(fetchJson).toHaveBeenCalledWith(url, expect.anything()));
  return JSON.parse(String((fetchJson.mock.calls.find(c => c[0] === url)?.[1] as { body: string }).body));
};
afterEach(() => { cleanup(); fetchJson.mockReset(); });

describe('a receipt with a warning', () => {
  const warnings: ReceiptWarning[] = [
    { kind: 'other_order', orderId: 5, orderNumber: '100100', status: 'accepted', statusTitle: 'تأییدشده' }, { kind: 'treasury', transactionNumber: 'TR-12' }, { kind: 'before_order' },
  ];

  it('names the other order with a link, the treasury receipt and the early time, and confirms only with a reason', async () => {
    show(order({ receipts: [receipt(warnings)] }, { confirm: true, reject: true, cancel: true }));
    const note = await screen.findByRole('note', { name: 'هشدار رسید' });
    expect(note.textContent).toMatch(/سفارش ۱۰۰۱۰۰ هم آمده است \(تأییدشده\)/);
    expect(note.textContent).toContain('TR-۱۲');
    expect(note.textContent).toContain('پیش از ثبت این سفارش است');
    expect(screen.getByRole('link', { name: 'سفارش ۱۰۰۱۰۰' }).getAttribute('href')).toBe('/site-orders?id=5');
    expect((await button('تأیید پرداخت')).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('دلیل پذیرفتن رسیدی که هشدار دارد'), { target: { value: 'دو واریز جدا دیده شد' } });
    fireEvent.click(await button('تأیید پرداخت'));
    expect(await sentTo('confirm')).toEqual({ receiptIds: [1], note: 'دو واریز جدا دیده شد', version: 4 });
  });

  it('shows the reason beside a receipt that was taken with one', async () => {
    show(order({ status: 'paid', receipts: [receipt([], { status: 'accepted', statusTitle: 'تأییدشده', reviewNote: 'در صورتحساب دیده شد' })] }, {}));
    expect(await screen.findByText(/دلیل پذیرفتن با هشدار: در صورتحساب دیده شد/)).toBeTruthy();
  });
});

describe('a payment that came after the order ended', () => {
  it('is revived with one press', async () => {
    show(order(LATE, { latePayment: true, reject: true }));
    expect(await screen.findByRole('region', { name: 'پرداخت دیرهنگام' })).toBeTruthy();
    // the ordinary confirm box is not there: the money of an ended order is not confirmed as it is
    expect(screen.queryByRole('button', { name: /^تأیید پرداخت/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'رد این رسید' })).toBeTruthy();
    fireEvent.click(await button('سفارش را زنده کن'));
    expect(await sentTo('revive')).toEqual({ version: 4 });
  });

  it('is taken to go back after a second press', async () => {
    show(order(LATE, { latePayment: true, reject: true }));
    fireEvent.click(await button('پول باید برگردد'));
    expect(fetchJson.mock.calls.every(c => !String(c[0]).endsWith('/take-late-money'))).toBe(true);
    fireEvent.click(await button('ثبت پول برای برگشت'));
    expect(await sentTo('take-late-money')).toEqual({ version: 4 });
  });

  it('offers nothing to a colleague who only looks', async () => {
    show(order(LATE, { latePayment: true, reject: true }), false);
    await screen.findByText('مهلت پرداخت گذشت');
    expect(screen.queryByRole('region', { name: 'پرداخت دیرهنگام' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'رد این رسید' })).toBeNull();
  });
});

describe('the money owed back', () => {
  const owed = (refund: Partial<typeof REFUND> = {}, open = true) => order({ ...LATE, receipts: [], refund: { ...REFUND, ...refund } }, { refund: open });

  it('is paid back with the reference of the transfer', async () => {
    show(owed());
    fireEvent.click(await button('پول برگشت داده شد'));
    const send = await button('ثبت پرداخت');
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('شمارهٔ پیگیری واریز به خریدار'), { target: { value: '۱۲۳' } });
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('شمارهٔ پیگیری واریز به خریدار'), { target: { value: '۱۲۳۴۵۶' } });
    fireEvent.click(send);
    expect(await sentTo('refund-paid')).toEqual({ reference: '۱۲۳۴۵۶', version: 4 });
  });

  it('is closed without a payment only with a reason', async () => {
    show(owed());
    fireEvent.click(await button('بستن بی برگشت پول'));
    const close = await button('بستن');
    expect(close.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('چرا پول برنمی‌گردد؟'), { target: { value: 'سفارش دیگری گرفت' } });
    fireEvent.click(close);
    expect(await sentTo('refund-close')).toEqual({ note: 'سفارش دیگری گرفت', version: 4 });
  });

  it('shows how it ended and offers nothing more', async () => {
    show(owed({ status: 'paid', statusTitle: 'پول برگشت داده شد', closedBy: 'admin', closedAt: '2026-12-02T08:00:00Z', treasuryNumber: 'TR-20' }, false));
    expect((await screen.findByRole('region', { name: 'برگشت پول' })).textContent).toContain('TR-۲۰');
    expect(screen.queryByRole('button', { name: 'پول برگشت داده شد' })).toBeNull();
  });
});

describe('cancelling an order', () => {
  it('with a receipt waiting asks first whether the money arrived', async () => {
    show(order({}, { confirm: true, reject: true, cancel: true }));
    fireEvent.click(await button('لغو سفارش'));
    expect((await button('بله، لغو شود')).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('بله، رسیده و باید به خریدار برگردد'));
    fireEvent.click(await button('بله، لغو شود'));
    expect(await sentTo('cancel')).toEqual({ moneyArrived: true, version: 4 });
  });

  it('asks for the reason too when the money of a receipt with a warning arrived', async () => {
    show(order({ receipts: [receipt([{ kind: 'before_order' }])] }, { confirm: true, reject: true, cancel: true }));
    fireEvent.click(await button('لغو سفارش'));
    fireEvent.click(screen.getByLabelText('نه، نرسیده؛ رسید رد شود'));
    expect((await button('بله، لغو شود')).disabled).toBe(false);
    fireEvent.click(screen.getByLabelText('بله، رسیده و باید به خریدار برگردد'));
    expect((await button('بله، لغو شود')).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('رسید هشدار دارد؛ چرا پولش پذیرفته می‌شود؟'), { target: { value: 'واریز دیده شد' } });
    fireEvent.click(await button('بله، لغو شود'));
    expect(await sentTo('cancel')).toEqual({ moneyArrived: true, note: 'واریز دیده شد', version: 4 });
  });

  it('with no receipt waiting asks nothing', async () => {
    show(order({ status: 'awaiting_payment', receipts: [], pendingAmount: '0', remainingAmount: PAYABLE }, { cancel: true }));
    fireEvent.click(await button('لغو سفارش'));
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(await button('بله، لغو شود'));
    expect(await sentTo('cancel')).toEqual({ version: 4 });
  });
});

describe('the waiting periods', () => {
  it('are whole days up to 30; only the late receipt and the end of an unanswered one may be off', () => {
    const lowest = { lateReceiptDays: 0, receiptReminderDays: 1, receiptEndDays: 0, refundDays: 1 };
    for (const field of FOLLOW_UP_DAY_FIELDS) {
      expect(followUpDaysError(field, lowest[field]), field).toBeNull();
      expect(followUpDaysError(field, 30), field).toBeNull();
      for (const bad of [lowest[field] - 1, 31, 1.5, Number.NaN]) expect(followUpDaysError(field, bad), `${field} ${bad}`).toMatch(/روز باشد/);
    }
  });
});
