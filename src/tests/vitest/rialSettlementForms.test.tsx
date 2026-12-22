import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithQuery } from './helpers/queryWrapper';

// v12: rial money on a foreign balance. The invoice form asks which money moved, and the treasury form which account of the
// party the rials settle; both send the rials, the currency and the agreed rate, and the invoice takes its own currency.
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
const toastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a) },
  default: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a) },
}));
vi.mock('../../contexts/AuthContext', async (importOriginal) => ({ ...(await importOriginal<object>()), useHasAnyPermission: () => true, useHasPermission: () => false }));

import { InvoiceSettlementModal } from '../../components/invoices/InvoiceSettlementModal';
import { TreasuryTransactionModal } from '../../components/accounting/treasury/TreasuryTransactionModal';
import { rialAfterRate, rialSettlementUnits, settleAllWithRial } from '../../lib/invoices/rialSettlementForm';
import { settlingSide } from '../../lib/treasury/foreignSettlement';
import { treasuryExportRows } from '../../lib/treasury/treasuryExport';
import type { BankAccount, Customer, TreasuryTransaction } from '../../types';

const accounts = [
  { id: 1, title: 'بانک ملت ریالی', type: 'bank', currency: 'IRR', code: '1101' },
  { id: 3, title: 'حساب دلاری', type: 'bank', currency: 'USD', code: '1103' },
];
const invoice = { id: 2, type: 'invoice', ref_number: 'INV-2', buyer_name: 'مشتری دبی', partyId: 7, currency: 'USD', payableAmount: 1000, paidAmount: 0, remainingAmount: 1000 };

const posted = async () => {
  await waitFor(() => expect(fetchJson).toHaveBeenCalledWith('/accounting/treasury', expect.anything()));
  return JSON.parse(String((fetchJson.mock.calls.find(([u]) => u === '/accounting/treasury') as [string, { body: string }])[1].body)) as Record<string, unknown>;
};
const amountField = () => screen.getByPlaceholderText('مبلغ را وارد کنید...') as HTMLInputElement;
const digits = (value: string) => value.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[^\d.]/g, '');

function openInvoice(doc: Omit<typeof invoice, 'partyId'> & { partyId: number | null } = invoice) {
  fetchJson.mockImplementation((url: string) => Promise.resolve(url === '/accounting/bank-accounts/options' ? accounts : { success: true }));
  renderWithQuery(<InvoiceSettlementModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} document={doc} />);
}

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  toastError.mockReset();
});

describe('what the rials come to', () => {
  it('counts the units to four decimals and leaves what is beyond the invoice on account', () => {
    expect(rialSettlementUnits(650_000_000, '650000', 1000)).toEqual({ units: 1000, onDocument: 1000, onAccount: 0 });
    expect(rialSettlementUnits(715_000_000, '650000', 1000)).toEqual({ units: 1100, onDocument: 1000, onAccount: 100 });
    expect(rialSettlementUnits(100_000_000, '650000', 1000)).toEqual({ units: 153.8462, onDocument: 153.8462, onAccount: 0 });
    expect(rialSettlementUnits(650_000_000, '', 1000)).toEqual({ units: 0, onDocument: 0, onAccount: 0 });
  });

  it('the rials follow the rate until they are typed, and the rate comes from them when only they are known', () => {
    expect(rialAfterRate('', '', '650000', 1000)).toBe('650000000');
    expect(rialAfterRate('650000000', '650000', '660000', 1000)).toBe('660000000');
    expect(rialAfterRate('300000000', '650000', '660000', 1000)).toBe('300000000');
    expect(rialAfterRate('650000000', '650000', '', 1000)).toBe('');
    expect(settleAllWithRial(0, '650000', 1234.56)).toEqual({ rial: '802464000', rate: '650000' });
    const fromRials = settleAllWithRial(800_000_000, '', 1234.56);
    expect(fromRials).toEqual({ rial: '800000000', rate: '648004.1472' });
    expect(rialSettlementUnits(800_000_000, String(fromRials?.rate), 1234.56)).toEqual({ units: 1234.56, onDocument: 1234.56, onAccount: 0 });
    expect(settleAllWithRial(0, '', 1000)).toBeNull();
  });

  it('a row settles its own amount, or the units of its foreign balance', () => {
    expect(settlingSide({ amount: 5, currency: null })).toEqual({ currency: 'IRR', amount: 5 });
    expect(settlingSide({ amount: 650_000_000, currency: 'IRR', settlementCurrency: 'USD', settlementAmount: 1000 })).toEqual({ currency: 'USD', amount: 1000 });
  });

  it('the Excel export names the units and the rate', () => {
    const rows = treasuryExportRows([
      { id: 1, type: 'receipt', date: '2026-10-07', amount: 650_000_000, settlementCurrency: 'USD', settlementRate: 650_000, settlementAmount: 1000 },
      { id: 2, type: 'receipt', date: '2026-10-07', amount: 1_000_000 },
    ] as unknown as TreasuryTransaction[]);
    expect(rows.map(r => r['تسویهٔ حساب ارزی'])).toEqual(['۱٬۰۰۰ دلار با نرخ ۶۵۰٬۰۰۰ ریال', '—']);
  });
});

describe('the invoice settlement form', () => {
  it('takes rials for a dollar invoice at the agreed rate and puts dollars on it', async () => {
    openInvoice();
    await screen.findByDisplayValue(/حساب دلاری/);
    fireEvent.click(screen.getByRole('radio', { name: 'ریال' }));
    const select = await screen.findByDisplayValue(/بانک ملت ریالی/) as HTMLSelectElement;
    expect(Array.from(select.options).some(o => o.text.includes('حساب دلاری'))).toBe(false);
    expect(amountField().value).toBe('');
    fireEvent.change(screen.getByLabelText(/نرخ توافقی/), { target: { value: '650000' } });
    expect(digits(amountField().value)).toBe('650000000');
    expect(screen.getByTestId('rial-settlement-units').textContent).toContain('۱٬۰۰۰ دلار');
    fireEvent.click(screen.getByText('تایید و ثبت تسویه'));
    const body = await posted();
    expect(body).toMatchObject({
      amount: 650_000_000, currency: 'IRR', bankAccountId: 1, partyId: 7, settlementCurrency: 'USD', settlementRate: '650000',
      allocations: [{ documentId: 2, amount: 1000 }],
    });
    expect(body.documentId).toBeUndefined();
    expect(body.exchangeRate).toBeUndefined();
  });

  it('works out the rate from the rials, and keeps the rest on account', async () => {
    openInvoice();
    await screen.findByDisplayValue(/حساب دلاری/);
    fireEvent.click(screen.getByRole('radio', { name: 'ریال' }));
    fireEvent.click(screen.getByText('تسویه کل مانده'));
    expect(toastError).toHaveBeenCalledWith('نخست نرخ توافقی یا مبلغ ریالی را وارد کنید.');
    fireEvent.change(amountField(), { target: { value: '649987000' } });
    fireEvent.click(screen.getByText('تسویه کل مانده'));
    expect(digits((screen.getByLabelText(/نرخ توافقی/) as HTMLInputElement).value)).toBe('649987');
    fireEvent.change(amountField(), { target: { value: '714985700' } });
    expect(screen.getByText(/بیش از مانده فاکتور است/)).toBeTruthy();
    fireEvent.click(screen.getByText('تایید و ثبت تسویه'));
    expect(await posted()).toMatchObject({ amount: 714_985_700, settlementRate: '649987', allocations: [{ documentId: 2, amount: 1000 }] });
  });

  it('back to dollars asks for dollars again, and an invoice without a listed party takes no rials', async () => {
    openInvoice();
    await screen.findByDisplayValue(/حساب دلاری/);
    fireEvent.click(screen.getByRole('radio', { name: 'ریال' }));
    fireEvent.click(screen.getByRole('radio', { name: 'دلار' }));
    await screen.findByDisplayValue(/حساب دلاری/);
    expect(digits(amountField().value)).toBe('1000');
    cleanup();
    openInvoice({ ...invoice, partyId: null });
    expect((await screen.findByRole('radio', { name: 'ریال' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    openInvoice({ ...invoice, currency: 'IRR' });
    await screen.findByDisplayValue(/بانک ملت ریالی/);
    expect(screen.queryByRole('radio', { name: 'ریال' })).toBeNull();
  });

  it('picks a rial account when the accounts come after the choice of rials, and asks for the agreed rate', async () => {
    let answer: (rows: typeof accounts) => void = () => undefined;
    fetchJson.mockImplementation((url: string) => (url === '/accounting/bank-accounts/options'
      ? new Promise(resolve => { answer = resolve; })
      : Promise.resolve({ success: true })));
    renderWithQuery(<InvoiceSettlementModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} document={invoice} />);
    fireEvent.click(await screen.findByRole('radio', { name: 'ریال' }));
    answer(accounts);
    await screen.findByDisplayValue(/بانک ملت ریالی/);
    fireEvent.change(amountField(), { target: { value: '650000000' } });
    fireEvent.click(screen.getByText('تایید و ثبت تسویه'));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('لطفاً نرخ توافقی (ریال برای هر واحد ارز) را وارد کنید.'));
    expect(fetchJson).not.toHaveBeenCalledWith('/accounting/treasury', expect.anything());
  });
});

describe('the treasury form', () => {
  it('asks which account of the customer the rials settle, and offers the invoices of that currency', async () => {
    fetchJson.mockImplementation((url: string) => Promise.resolve(
      url.startsWith('/documents/settlement-options') && url.includes('currency=USD')
        ? [{ id: 2, refNumber: 'INV-2', type: 'invoice', status: 'final', date: '2026-10-07', currency: 'USD', payable: 1000, settled: 0, remaining: 1000, allocatedHere: 0 }]
        : url.startsWith('/documents/settlement-options') ? [] : {},
    ));
    const onSave = vi.fn(async (_data: Record<string, unknown>) => undefined);
    const bank = { id: 5, code: '1003-01', title: 'بانک آزمون', type: 'bank', currency: 'IRR', currentBalance: 10_000_000, accountId: 40 } as unknown as BankAccount;
    const customer = { id: 7, name: 'مشتری دبی', partyType: 'customer' } as unknown as Customer;
    const { container } = renderWithQuery(
      <TreasuryTransactionModal isOpen onClose={() => undefined} type="receipt" bankAccounts={[bank]} customers={[customer]} personnelList={[]} appCurrency="IRR" onSave={onSave} />,
    );
    fireEvent.change(screen.getByLabelText(/حساب بانکی \/ صندوق مرتبط/), { target: { value: '5' } });
    expect(screen.queryByLabelText(/کدام حساب مشتری را تسویه می‌کند/)).toBeNull();
    fireEvent.click(screen.getByText('جست‌وجو و انتخاب مشتری...'));
    fireEvent.click(await screen.findByText('مشتری دبی'));
    fireEvent.change(await screen.findByLabelText(/کدام حساب مشتری را تسویه می‌کند/), { target: { value: 'USD' } });
    fireEvent.change(screen.getByPlaceholderText('۱٬۰۰۰٬۰۰۰'), { target: { value: '325000000' } });
    fireEvent.change(screen.getByLabelText(/نرخ توافقی/), { target: { value: '650000' } });
    expect(await screen.findByText('۵۰۰ دلار', { selector: 'p > span' })).toBeTruthy();
    await screen.findByText(/INV-2|INV-۲/);
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({
      amount: 325_000_000, currency: 'IRR', settlementCurrency: 'USD', settlementRate: 650_000, allocations: [{ documentId: 2, amount: 500 }],
    });
  });
});
