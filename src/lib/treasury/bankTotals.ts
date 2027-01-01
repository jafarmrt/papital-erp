import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';
import { normalizeTreasuryCurrency } from './treasuryCurrency.js';

/**
 * v12: the totals of treasury accounts beside the ledger, one per currency (empty = rial), rials first and then by code. An
 * account's balances are in its own currency, so 500 dollars are never added to rials. One rule for «سلامت خزانه» in the
 * treasury page and the reconciliation report of the server.
 */
export interface BankCurrencyTotals {
  currency: string;
  ledger: number;
  treasury: number;
  /** of every account that differs */
  discrepancy: number;
  /** the part of `discrepancy` that only waits for draft vouchers (`pending_approval`); none when nothing waits */
  pendingApproval?: number;
}

export function bankTotalsByCurrency(banks: ReadonlyArray<{
  currency?: string | null;
  ledgerBalance?: DecimalValue | null;
  treasuryBalance?: DecimalValue | null;
  discrepancy?: DecimalValue | null;
  syncStatus?: string | null;
}>): BankCurrencyTotals[] {
  const totals = new Map<string, Record<'ledger' | 'treasury' | 'discrepancy' | 'waiting', FinancialDecimal>>();
  for (const bank of banks) {
    const currency = String(normalizeTreasuryCurrency(bank.currency) ?? 'IRR');
    const sum = totals.get(currency) ?? { ledger: fin(0), treasury: fin(0), discrepancy: fin(0), waiting: fin(0) };
    totals.set(currency, {
      ledger: sum.ledger.add(bank.ledgerBalance ?? 0),
      treasury: sum.treasury.add(bank.treasuryBalance ?? 0),
      discrepancy: sum.discrepancy.add(bank.discrepancy ?? 0),
      waiting: sum.waiting.add(bank.syncStatus === 'pending_approval' ? bank.discrepancy ?? 0 : 0),
    });
  }
  return [...totals.entries()]
    .sort(([a], [b]) => (a === 'IRR' ? -1 : b === 'IRR' ? 1 : a.localeCompare(b)))
    .map(([currency, sum]) => ({
      currency, ledger: sum.ledger.toNumber(), treasury: sum.treasury.toNumber(), discrepancy: sum.discrepancy.toNumber(),
      ...(sum.waiting.isZero() ? {} : { pendingApproval: sum.waiting.toNumber() }),
    }));
}

/** v12: the differences nobody explains: a draft voucher that waits for approval is not «مغایرت» */
export const unexplainedDifference = (totals: BankCurrencyTotals): number =>
  fin(totals.discrepancy).subtract(totals.pendingApproval ?? 0).toNumber();
