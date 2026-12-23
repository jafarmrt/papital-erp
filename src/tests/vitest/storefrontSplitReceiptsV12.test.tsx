import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AdminOrderDetail, AdminReceipt } from '../../lib/storefront/storefrontOrderContracts';

/**
 * v12 phase 10 (launch pack part 6, site review 2.1): the ERP's site order with several receipts. The waiting ones are
 * confirmed together by one «تأیید پرداخت» that names them all, offered only when the server says their sum equals the
 * payable amount; with less, the colleague is told what is left, or, when the buyer may send no more, to reject one or
 * cancel. A PAYA or SATNA receipt shows its kind and no card digits.
 */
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

const receipt = (id: number, amount: string, kind: 'card' | 'sheba', status: AdminReceipt['status'] = 'pending'): AdminReceipt => ({
  id, reference: `REF${id}`, paidAt: '2026-11-30T08:00:00Z', transferKind: kind, transferKindTitle: kind === 'sheba' ? 'پایا یا ساتنا (شبا)' : 'کارت‌به‌کارت',
  cardLast4: kind === 'card' ? '1234' : '', amount, status, statusTitle: status === 'pending' ? 'در انتظار بررسی' : 'ردشده',
  rejectReason: status === 'rejected' ? 'مبلغ کم است' : '', createdAt: '2026-11-30T08:01:00Z', hasImage: false, reviewedBy: '', reviewedAt: null,
  treasuryTransactionId: null, warnings: [], reviewNote: '',
});

function order(receipts: AdminReceipt[], sums: { pending: string; remaining: string }, confirm: boolean): AdminOrderDetail {
  return {
    number: '100200', status: 'payment_submitted', statusTitle: 'در انتظار تأیید پرداخت', createdAt: '2026-11-30T07:00:00Z', payBefore: null,
    recipient: { name: 'گیرنده', phone: '09120000000', province: 'تهران', city: 'تهران', address: 'نشانی', postalCode: '1234567890' },
    orderedBy: { name: 'گیرنده', phone: '09120000000', email: '' }, gift: null, note: '',
    shipping: { code: 'post', title: 'پست', kind: 'cost', amount: '500000' }, lines: [], itemsAmount: '12500000', saleAmount: '0', payableAmount: '13000000',
    payableToman: '1300000', pendingAmount: sums.pending, remainingAmount: sums.remaining, remainingToman: sums.remaining.slice(0, -1) || '0',
    trackingCode: '', cancelReason: null, cancelReasonTitle: '', paymentMethod: 'card', paymentMethodTitle: 'کارت‌به‌کارت', wholesale: false, discount: null,
    id: 7, version: 4, customerId: 3, documentId: 9, documentRef: 'PF-9', documentStatus: 'proforma', receipts, updatedBy: '', buyer: null, group: null,
    actions: { confirm, reject: true, cancel: true, approveOnAccount: false, fulfil: null, latePayment: false, refund: false }, refund: null,
  };
}

const show = (detail: AdminOrderDetail) => {
  fetchJson.mockImplementation(async (url: string) => (url.endsWith('/confirm') ? { data: { ...detail, status: 'paid' } } : { data: detail }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MemoryRouter><QueryClientProvider client={client}><StorefrontOrderDetail id={7} canManage onClose={() => {}} /></QueryClientProvider></MemoryRouter>);
};

afterEach(() => { cleanup(); fetchJson.mockReset(); });

describe('a site order paid with several receipts', () => {
  it('confirms every waiting receipt with one button once they add up to the amount', async () => {
    show(order([receipt(1, '12500000', 'card'), receipt(2, '500000', 'sheba')], { pending: '13000000', remaining: '0' }, true));
    const confirm = await screen.findByRole('button', { name: 'تأیید پرداخت (۲ رسید)' });
    expect(screen.getByText(/پایا یا ساتنا \(شبا\)/)).toBeTruthy();
    expect(screen.getAllByText(/کارت \*\*\*\*/)).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'رد این رسید' })).toHaveLength(2);
    fireEvent.click(confirm);
    await waitFor(() => expect(fetchJson).toHaveBeenCalledWith('/storefront/orders/7/confirm', expect.anything()));
    const sent = JSON.parse(String((fetchJson.mock.calls.find(c => String(c[0]).endsWith('/confirm'))?.[1] as { body: string }).body));
    expect(sent).toEqual({ receiptIds: [1, 2], version: 4 });
  });

  it('offers no confirm while the sum is short, and says what is left', async () => {
    show(order([receipt(1, '12500000', 'card')], { pending: '12500000', remaining: '500000' }, false));
    expect(await screen.findByText(/خریدار هنوز .* دیگر باید بفرستد/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^تأیید پرداخت/ })).toBeNull();
  });

  it('tells the colleague to reject or cancel when the buyer may send no more', async () => {
    const three = [receipt(1, '10', 'card'), receipt(2, '10', 'card'), receipt(3, '10', 'sheba')];
    show(order(three, { pending: '30', remaining: '12999970' }, false));
    expect(await screen.findByText(/خریدار رسید دیگری نمی‌تواند بفرستد/)).toBeTruthy();
  });

  it('warns when the waiting receipts pass the amount', async () => {
    show(order([receipt(1, '13000000', 'card'), receipt(2, '10', 'card')], { pending: '13000010', remaining: '0' }, false));
    expect(await screen.findByText(/جمع رسیدها از مبلغ قابل پرداخت بیشتر است/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^تأیید پرداخت/ })).toBeNull();
  });

  // v12 phase 11b: the items before the sales, the sale total and the code each on a row of their own
  it('shows what the sale and the code took off beside the items before the sale', async () => {
    const base = order([], { pending: '0', remaining: '13000000' }, false);
    show({ ...base, itemsAmount: '12500000', saleAmount: '2500000', discount: { code: 'YALDA', title: 'یلدا', amount: '1000000', amountToman: '100000' }, payableAmount: '12000000' });
    expect(await screen.findByText('تخفیف حراج')).toBeTruthy();
    expect(screen.getByText(/۱۵٬۰۰۰٬۰۰۰/)).toBeTruthy();
    expect(screen.getByText(/− ۲٬۵۰۰٬۰۰۰/)).toBeTruthy();
    expect(screen.getByText('YALDA')).toBeTruthy();
  });

  it('shows no sale row on an order without a sale', async () => {
    show(order([], { pending: '0', remaining: '13000000' }, false));
    await screen.findByText('جمع کالاها');
    expect(screen.queryByText('تخفیف حراج')).toBeNull();
  });
});
