import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../api', () => ({ fetchJson: vi.fn(async () => ({ code: 'BANK-09' })) }));

import { BankAccountModal } from '../../components/accounting/treasury/BankAccountModal';
import { OPENING_RATE_REQUIRED_MESSAGE } from '../../lib/treasury/openingRate';
import type { Account, BankAccount } from '../../types';

afterEach(cleanup);

/**
 * v12: the account form asks a foreign account for «نرخ روز آغاز» with its opening balance and shows before saving what a
 * new rate does to an approved opening voucher. Red on v12.6.3: the form had no such field and sent no rate.
 */
const SHOWN = { rate: /نرخ روز آغاز/, balance: /موجودی اولیه/, currency: 'ارز حساب', title: 'مثال: حساب جاری ملت - کارگاه' } as const;
const LEDGER = { id: 11, code: '1004', name: 'بانک‌های ارزی', isActive: 1 } as unknown as Account;

const dollarBank = (overrides: Partial<BankAccount>): BankAccount => ({
  id: 7, code: 'BANK-07', title: 'Dollar bank', type: 'bank', currency: 'USD', initialBalance: 1000, accountId: 11, openingDate: '2026-04-05', ...overrides,
});

function renderForm(editingBank: BankAccount | null) {
  const onSave = vi.fn(async (..._args: unknown[]) => undefined);
  render(<BankAccountModal isOpen onClose={() => undefined} editingBank={editingBank} accounts={[LEDGER]} appCurrency="IRR" onSave={onSave} />);
  const submit = () => fireEvent.submit(screen.getByPlaceholderText(SHOWN.title).closest('form') as HTMLFormElement);
  const sent = (call = 0) => onSave.mock.calls[call][0] as { openingExchangeRate?: number | null };
  return { onSave, submit, sent };
}

describe('opening rate of a foreign account', () => {
  it('a rial account has no rate field, a dollar account does', () => {
    renderForm(null);
    expect(screen.queryByLabelText(SHOWN.rate)).toBeNull();
    fireEvent.change(screen.getByLabelText(SHOWN.currency), { target: { value: 'USD' } });
    expect(screen.getByLabelText(SHOWN.rate)).toBeTruthy();
  });

  it('a new rate on an approved opening voucher is previewed as a draft correction and sent', async () => {
    const { onSave, submit, sent } = renderForm(dollarBank({ openingVoucherIssued: true, openingDateLocked: true, openingExchangeRate: null, openingApproved: { amount: 1000, rial: 1000, rates: [1], atStoredRate: true } }));
    expect(screen.queryByTestId('opening-rate-correction')).toBeNull();
    fireEvent.change(screen.getByLabelText(SHOWN.rate), { target: { value: '900000' } });
    expect(screen.getByTestId('opening-rate-correction').textContent).toContain('۹۰۰٬۰۰۰٬۰۰۰');
    submit();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sent().openingExchangeRate).toBe(900000);
  });

  it('the preview counts the approved part only, and nothing while the rate is the stored one', () => {
    // 1,000 dollars approved at 900,000; the stored 950,000 waits as a draft correction, and 500 more dollars wait too
    renderForm(dollarBank({ initialBalance: 1500, openingDateLocked: true, openingExchangeRate: 950000, openingApproved: { amount: 1000, rial: 900_000_000, rates: [900000], atStoredRate: true } }));
    expect(screen.queryByTestId('opening-rate-correction')).toBeNull();
    fireEvent.change(screen.getByLabelText(SHOWN.rate), { target: { value: '960000' } });
    expect(screen.getByTestId('opening-rate-correction').textContent).toContain('۹۶۰٬۰۰۰٬۰۰۰');
    fireEvent.change(screen.getByLabelText(SHOWN.rate), { target: { value: '900000' } });
    expect(screen.queryByTestId('opening-rate-correction')).toBeNull();
  });

  it('the stored rate of a reopened year is announced and sent again, also when the average is right', async () => {
    const { onSave, submit, sent } = renderForm(dollarBank({ openingDateLocked: true, openingExchangeRate: 900000, openingApproved: { amount: 1000, rial: 900_000_000, rates: [1, 900000], atStoredRate: false } }));
    expect(screen.getByTestId('opening-rate-correction').textContent).toContain('سند اصلاحی');
    submit();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sent().openingExchangeRate).toBe(900000);
  });

  it('one rial of rounding in the books announces no correction', () => {
    renderForm(dollarBank({ initialBalance: 1221.7497, openingDateLocked: true, openingExchangeRate: 850000, openingApproved: { amount: 1221.7497, rial: 977_399_761, rates: [800000], atStoredRate: true } }));
    fireEvent.change(screen.getByLabelText(SHOWN.rate), { target: { value: '800000' } });
    expect(screen.queryByTestId('opening-rate-correction')).toBeNull();
  });

  it('a balance of zero that moved at another rate is corrected day by day, and the form says so', () => {
    renderForm(dollarBank({ initialBalance: 0, openingDateLocked: true, openingExchangeRate: null, openingApproved: { amount: 0, rial: 0, rates: [1], atStoredRate: true } }));
    fireEvent.change(screen.getByLabelText(SHOWN.rate), { target: { value: '900000' } });
    expect(screen.getByTestId('opening-rate-correction').textContent).toContain('برای هر روز');
  });

  it('a zeroed dollar account that becomes a euro account announces no correction of its dollar vouchers', () => {
    renderForm(dollarBank({ initialBalance: 0, openingDateLocked: true, openingExchangeRate: 900000, openingApproved: { amount: 0, rial: 0, rates: [900000], atStoredRate: true } }));
    fireEvent.change(screen.getByLabelText(SHOWN.currency), { target: { value: 'EUR' } });
    fireEvent.change(screen.getByLabelText(SHOWN.rate), { target: { value: '1000000' } });
    expect(screen.queryByTestId('opening-rate-correction')).toBeNull();
  });

  it('a new currency sends its rate even when the number is the old one', async () => {
    const { onSave, submit, sent } = renderForm(dollarBank({ openingExchangeRate: 900000 }));
    fireEvent.change(screen.getByLabelText(SHOWN.currency), { target: { value: 'EUR' } });
    fireEvent.change(screen.getByLabelText(SHOWN.rate), { target: { value: '900000' } });
    submit();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sent().openingExchangeRate).toBe(900000);
  });

  it('an older account without a rate can be renamed, but its balance does not change without one', async () => {
    const { onSave, submit, sent } = renderForm(dollarBank({ openingVoucherIssued: true, openingDateLocked: true, openingExchangeRate: null, openingApproved: { amount: 1000, rial: 1000, rates: [1], atStoredRate: true } }));
    fireEvent.change(screen.getByPlaceholderText(SHOWN.title), { target: { value: 'Dollar bank renamed' } });
    submit();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(sent()).not.toHaveProperty('openingExchangeRate');
  });

  it('lowering an older balance to zero asks for the rate at the field, linked to its message', async () => {
    const { onSave, submit } = renderForm(dollarBank({ openingVoucherIssued: true, openingDateLocked: true, openingExchangeRate: null, openingApproved: { amount: 1000, rial: 1000, rates: [1], atStoredRate: true } }));
    fireEvent.change(screen.getByLabelText(SHOWN.balance), { target: { value: '0' } });
    submit();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(OPENING_RATE_REQUIRED_MESSAGE);
    const field = screen.getByLabelText(SHOWN.rate);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toContain(alert.id);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('a stored rate is not cleared while the account has a balance', async () => {
    const { onSave, submit } = renderForm(dollarBank({ openingExchangeRate: 900000, openingApproved: { amount: 1000, rial: 900_000_000, rates: [900000], atStoredRate: true } }));
    fireEvent.change(screen.getByLabelText(SHOWN.rate), { target: { value: '' } });
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe(OPENING_RATE_REQUIRED_MESSAGE);
    expect(onSave).not.toHaveBeenCalled();
  });
});
