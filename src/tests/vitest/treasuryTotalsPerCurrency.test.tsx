import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { TreasuryHealthBanner } from '../../components/accounting/treasury/TreasuryHealthBanner';
import { useTreasuryCalculations } from '../../components/accounting/treasury/useTreasuryCalculations';
import { bankTotalsByCurrency } from '../../lib/treasury/bankTotals';
import type { BankAccount } from '../../types';

// v12: the treasury page added 500 dollars to 1,160,000,000 rials and called the sum «میزان مغایرت کل»
const accounts = [
  { id: 1, currency: 'USD', ledgerBalance: 1500, treasuryBalance: 1000, discrepancy: 500, syncStatus: 'discrepant' },
  { id: 2, currency: 'IRR', ledgerBalance: 5_000_000, treasuryBalance: 7_000_000, discrepancy: 2_000_000, syncStatus: 'discrepant' },
  { id: 3, currency: null, ledgerBalance: 1_000_000, treasuryBalance: 1_000_000, discrepancy: 0, syncStatus: 'synced' },
  { id: 4, currency: 'EUR', currentBalance: 20, discrepancy: 0, syncStatus: 'synced' },
] as unknown as BankAccount[];

const texts = (id: string) => Array.from(screen.getByTestId(id).children).map(e => e.textContent);

afterEach(cleanup);

describe('treasury totals', () => {
  it('each currency has its own, rials first', () => {
    expect(bankTotalsByCurrency([{ currency: 'usd', treasuryBalance: 1 }, { currency: '', treasuryBalance: '0.1' }, { currency: 'ریال', treasuryBalance: '0.2' }]))
      .toEqual([{ currency: 'IRR', ledger: 0, treasury: 0.3, discrepancy: 0 }, { currency: 'USD', ledger: 0, treasury: 1, discrepancy: 0 }]);
    const { result } = renderHook(() => useTreasuryCalculations({ bankAccounts: accounts }));
    expect(result.current.summary.totals).toEqual([
      { currency: 'IRR', ledger: 6_000_000, treasury: 8_000_000, discrepancy: 2_000_000 },
      { currency: 'EUR', ledger: 20, treasury: 20, discrepancy: 0 },
      { currency: 'USD', ledger: 1500, treasury: 1000, discrepancy: 500 },
    ]);
  });

  it('the banner lists a line for each currency, and a difference only where there is one', () => {
    const totals = bankTotalsByCurrency(accounts);
    render(<TreasuryHealthBanner totals={totals} syncedAccountsCount={2} discrepantAccountsCount={2} totalAccountsCount={4} appCurrency="IRR" />);
    expect(texts('treasury-ledger-totals')).toEqual(['۶٬۰۰۰٬۰۰۰ ریال', '۰ یورو', '۱٬۵۰۰ دلار']);
    expect(texts('treasury-discrepancy-totals')).toEqual(['۲٬۰۰۰٬۰۰۰ ریال', '۵۰۰ دلار']);
    cleanup();
    render(<TreasuryHealthBanner totals={totals} syncedAccountsCount={2} discrepantAccountsCount={2} totalAccountsCount={4} appCurrency="TOMAN" />);
    expect(texts('treasury-discrepancy-totals')).toEqual(['۲۰۰٬۰۰۰ تومان', '۵۰۰ دلار']);
  });
});
