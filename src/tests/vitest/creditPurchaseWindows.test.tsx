import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../contexts/AuthContext', () => ({ useHasAnyPermission: () => true }));

import { ColleagueExpenseModal } from '../../components/accounting/treasury/ColleagueExpenseModal';
import { colleaguePurchaseProblem } from '../../components/accounting/treasury/ColleaguePurchaseFields';
import { CreditPurchaseModal } from '../../components/accounting/treasury/CreditPurchaseModal';
import { creditPurchaseProblem, type CreditPurchase } from '../../lib/treasury/creditPurchase';
import type { OpenSettlementDocument } from '../../lib/treasury/settlementAllocation';
import type { Customer, Personnel } from '../../types';
import { renderWithQuery } from './helpers/queryWrapper';

// v12 request 20: the two windows of a purchase on credit and of goods a colleague paid for, and what they refuse before sending

const SUPPLIER = 'فروشندهٔ آزمون';
const COLLEAGUE = 'همکار آزمون';
const PAID = 'پرداخت‌شده';
const parties = [{ id: 40, name: SUPPLIER, partyType: 'supplier' }, { id: 41, name: 'مشتری آزمون', partyType: 'customer' }] as unknown as Customer[];
const personnel = [{ id: 8, fullName: COLLEAGUE, isActive: 1 }] as unknown as Personnel[];
const ACCOUNTS = [
  { id: 75, code: '7009', name: 'حمل', type: 'expense' },
  { id: 22, code: '2002', name: 'ابزار', type: 'asset' },
];
const PURCHASE: CreditPurchase = {
  id: 3, supplierId: 40, supplierName: SUPPLIER, date: '2026-05-01', reference: '51', accountId: 75, accountCode: '7009', accountName: 'حمل', projectId: null, projectTitle: '',
  amount: 1000000, settled: 800000, remaining: 200000, description: '', status: 'active', voucherId: 9, voucherNumber: 12,
  parts: [{ id: 1, source: 'treasury', sourceId: 5, sourceNumber: 'PAY-5', date: '2026-05-02', status: '', amount: 800000 }] as unknown as CreditPurchase['parts'],
};
const OPEN = [
  { type: 'receipt', id: 7, refNumber: '1007', status: 'final', date: '2026-04-20', currency: 'IRR', payable: 150000, settled: 0, remaining: 150000, allocatedHere: 0 },
  { type: 'credit_purchase', id: 3, refNumber: '51', status: 'final', date: '2026-05-01', currency: 'IRR', payable: 1000000, settled: 800000, remaining: 200000, allocatedHere: 0 },
] as unknown as OpenSettlementDocument[];

const sent = () => fetchJson.mock.calls.filter(call => (call[1] as { method?: string } | undefined)?.method === 'POST')
  .map(call => ({ url: String(call[0]), body: JSON.parse(String((call[1] as { body: string }).body)) as Record<string, unknown> }));

beforeEach(() => {
  fetchJson.mockImplementation(async (url: string, options?: { method?: string }) => {
    if (options?.method === 'POST') return { ...PURCHASE, settled: 0 };
    if (url.includes('/purchase-accounts')) return { data: ACCOUNTS };
    if (url.includes('/credit-purchases')) return { data: { rows: [PURCHASE], totalRemaining: 200000 } };
    if (url.includes('/colleague-expenses')) return { data: { rows: [], owed: [] } };
    if (url.includes('/settlement-options')) return { data: OPEN };
    return [];
  });
});
afterEach(() => { cleanup(); fetchJson.mockReset(); });

const pickSupplier = async () => {
  fireEvent.click(screen.getByLabelText('تأمین‌کننده *'));
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(SUPPLIER) }));
};

describe('the window of a purchase on credit', () => {
  it('shows what is left of each purchase and the payments on it, and voids with a reason', async () => {
    renderWithQuery(<CreditPurchaseModal parties={parties} appCurrency="IRR" onClose={() => undefined} />);
    const list = await screen.findByRole('region', { name: 'خریدهای نسیه' });
    await within(list).findByText(SUPPLIER);
    expect(list.textContent).toContain('۲۰۰٬۰۰۰');
    expect(list.textContent).toContain('۸۰۰٬۰۰۰');
    expect(list.textContent).not.toContain(PAID);
    fireEvent.click(within(list).getByRole('button', { name: /ابطال خرید نسیه/ }));
    fireEvent.change(within(list).getByRole('textbox', { name: /دلیل ابطال/ }), { target: { value: 'اشتباه' } });
    fireEvent.click(within(list).getByRole('button', { name: 'تأیید' }));
    await waitFor(() => expect(sent()).toEqual([{ url: '/accounting/treasury/credit-purchases/3/void', body: { reason: 'اشتباه' } }]));
  });

  it('sends nothing without a supplier, then sends the purchase with the amount as typed', async () => {
    renderWithQuery(<CreditPurchaseModal parties={parties} appCurrency="IRR" onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'ثبت خرید نسیه' }));
    expect((await screen.findByRole('alert')).textContent).toContain('تأمین‌کننده');
    expect(sent()).toEqual([]);
    await pickSupplier();
    fireEvent.focus(screen.getByLabelText('حساب هزینه یا دارایی *'));
    fireEvent.click(await screen.findByText('حمل', { selector: 'li *' }));
    fireEvent.change(screen.getByLabelText('شماره فاکتور یا مرجع'), { target: { value: '۵۲' } });
    fireEvent.change(screen.getByLabelText('مبلغ (ریال) *'), { target: { value: '1000000.125' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت خرید نسیه' }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ url: '/accounting/treasury/credit-purchases', body: { supplierId: 40, accountId: 75, reference: '۵۲', amount: '1000000.125', projectId: null } });
  });

  it('says why a purchase is refused', () => {
    const base = { supplierId: 40, accountId: 75, amount: '100' };
    expect(creditPurchaseProblem(base)).toBe('');
    expect(creditPurchaseProblem({ ...base, amount: '0.12345' })).not.toBe('');
    expect(creditPurchaseProblem({ ...base, amount: '-1' })).not.toBe('');
    expect(creditPurchaseProblem({ ...base, reference: '51+52' })).not.toBe('');
    expect(creditPurchaseProblem({ ...base, accountId: null })).not.toBe('');
  });
});

describe('goods of a supplier a colleague paid for', () => {
  it('puts the amount on the open receipts, oldest first, and sends the parts', async () => {
    renderWithQuery(<ColleagueExpenseModal isOpen personnel={personnel} parties={parties} appCurrency="IRR" onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('radio', { name: 'خرید از تأمین‌کننده' }));
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: '8' } });
    await pickSupplier();
    fireEvent.change(screen.getByLabelText('مبلغی که همکار داده (ریال) *'), { target: { value: '200000' } });
    await screen.findAllByText(/۱۰۰۷/);
    // nothing of it may stay on account, so the choice is not offered
    expect(screen.queryByRole('radio', { name: 'همه علی‌الحساب' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^ثبت/ }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({
      url: '/accounting/treasury/colleague-purchases',
      body: { personnelId: 8, supplierId: 40, amount: '200000', allocations: [{ documentId: 7, amount: 150000 }, { creditPurchaseId: 3, amount: 50000 }] },
    });
  });

  it('refuses an amount beyond the debt it settles', () => {
    const supplier = { id: 40, name: SUPPLIER };
    expect(colleaguePurchaseProblem({ supplier, amount: '150000', parts: [{ documentId: 7, amount: 150000 }], partsProblem: null })).toBe('');
    expect(colleaguePurchaseProblem({ supplier, amount: '150001', parts: [{ documentId: 7, amount: 150000 }], partsProblem: null })).toContain('رسید');
    expect(colleaguePurchaseProblem({ supplier: null, amount: '1', parts: [], partsProblem: null })).not.toBe('');
  });
});
