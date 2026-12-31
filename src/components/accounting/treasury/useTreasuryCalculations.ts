import { useMemo } from 'react';
import { bankTotalsByCurrency } from '../../../lib/treasury/bankTotals';
import type { BankAccount } from '../../../types';

interface UseTreasuryCalculationsParams {
  bankAccounts: BankAccount[];
}

/**
 * جمع‌بندی سلامت حساب‌های خزانه. v9.0.102 (TD-509): فیلتر، صفحه‌بندی و مانده جاری تراکنش‌ها در سرور حساب می‌شود
 * (`useTreasuryTransactionPageQuery`)، نه روی کل فهرست در مرورگر.
 */
export function useTreasuryCalculations({ bankAccounts }: UseTreasuryCalculationsParams) {
  const safeBankAccounts = useMemo(() => Array.isArray(bankAccounts) ? bankAccounts : [], [bankAccounts]);

  // Dynamic reconciliation & balance health summary memoization
  const summary = useMemo(() => {
    const totals = bankTotalsByCurrency(safeBankAccounts.map(b => ({
      currency: b.currency, ledgerBalance: b.ledgerBalance ?? b.currentBalance, treasuryBalance: b.treasuryBalance ?? b.currentBalance, discrepancy: b.discrepancy, syncStatus: b.syncStatus,
    })));
    const syncedCount = safeBankAccounts.filter(b => b.syncStatus === 'synced').length;
    const discrepantCount = safeBankAccounts.filter(b => b.syncStatus === 'discrepant').length;
    // v10.1.66: an account whose only difference is a draft voucher is counted on its own, never as «همگام» or «مغایرت»
    const pendingApprovalCount = safeBankAccounts.filter(b => b.syncStatus === 'pending_approval').length;

    return {
      totals,
      syncedAccountsCount: syncedCount,
      discrepantAccountsCount: discrepantCount,
      pendingApprovalAccountsCount: pendingApprovalCount,
      totalAccountsCount: safeBankAccounts.length,
    };
  }, [safeBankAccounts]);

  return { safeBankAccounts, summary };
}
