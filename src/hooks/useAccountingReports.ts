import { useCallback } from 'react';
import { useOnDemandReport } from './accounting/useOnDemandReport';
import {
  BALANCE_SHEET_REPORT,
  countedChoices,
  fetchLedgerExport,
  INCOME_STATEMENT_REPORT,
  LEDGER_REPORT,
  TRIAL_BALANCE_REPORT,
  type CountedVouchersParam,
} from './accounting/useFinancialReportQueries';

/**
 * P3-8 (v7.0.104): هر گزارش فقط نتیجه آخرین پارامترهای خودش را نشان می‌دهد و «در حال بارگذاری» تا پایان همه
 * درخواست‌های در جریان می‌ماند. از نسخه React Query، پارامترها (سطح، بازه تاریخ، حساب) بخشی از کلید کش‌اند:
 * پاسخ دیررس پارامترهای قدیمی فقط در کش همان پارامترها می‌نشیند و درخواست قبلی با رفتن به پارامتر دیگر یا بسته
 * شدن صفحه لغو می‌شود. ذخیره سند/خزانه/چک این گزارش‌ها را باطل و دوباره خوانده می‌کند.
 */
export function useAccountingReports() {
  const trial = useOnDemandReport(TRIAL_BALANCE_REPORT);
  const income = useOnDemandReport(INCOME_STATEMENT_REPORT);
  const balance = useOnDemandReport(BALANCE_SHEET_REPORT);
  const ledger = useOnDemandReport(LEDGER_REPORT);
  const runTrial = trial.run;
  const runIncome = income.run;
  const runBalance = balance.run;
  const runLedger = ledger.run;

  // `counted`: «همراه اسناد اختتامیه» (v9.0.159, TD-545) and «با پیش‌نویس‌ها» (v12)
  const fetchTrialBalance = useCallback(async (level = 'subsidiary', startDate?: string, endDate?: string, counted?: CountedVouchersParam) => {
    await runTrial({ level, startDate: startDate || undefined, endDate: endDate || undefined, ...countedChoices(counted) });
  }, [runTrial]);

  const fetchIncomeStatement = useCallback(async (startDate?: string, endDate?: string, counted?: CountedVouchersParam) => {
    await runIncome({ startDate: startDate || undefined, endDate: endDate || undefined, ...countedChoices(counted) });
  }, [runIncome]);

  const fetchBalanceSheet = useCallback(async (asOfDate?: string, counted?: CountedVouchersParam) => {
    await runBalance({ asOfDate: asOfDate || undefined, ...countedChoices(counted) });
  }, [runBalance]);

  const fetchLedger = useCallback(async (accountId: number, startDate?: string, endDate?: string, includeDrafts?: boolean) => {
    await runLedger({ accountId, startDate: startDate || undefined, endDate: endDate || undefined, includeDrafts: includeDrafts || undefined });
  }, [runLedger]);

  // v11 phase 6.1ch (M13): another page of the card last run (its account and dates)
  const lastLedgerParams = ledger.params;
  const goToLedgerPage = useCallback(async (page: number) => {
    if (lastLedgerParams) await runLedger({ ...lastLedgerParams, page });
  }, [runLedger, lastLedgerParams]);
  // ... and every row of it, for its print
  const loadLedgerForPrint = useCallback(
    async () => (lastLedgerParams ? fetchLedgerExport(lastLedgerParams) : null),
    [lastLedgerParams],
  );

  return {
    reportsLoading: trial.loading || income.loading || balance.loading || ledger.loading,
    trialRead: trial.read,
    incomeRead: income.read,
    balanceRead: balance.read,
    ledgerRead: ledger.read,
    /** what each report on screen was read for (its period, level and counted vouchers), for its heading */
    shownReports: { trial: trial.shownParams, income: income.shownParams, balance: balance.shownParams, ledger: ledger.shownParams },
    /** the card last asked for: until its answer comes, another one may be on screen */
    askedLedger: ledger.params,
    trialBalance: trial.data,
    incomeStatement: income.data,
    balanceSheet: balance.data,
    ledgerReport: ledger.data,
    fetchTrialBalance,
    fetchIncomeStatement,
    fetchBalanceSheet,
    fetchLedger,
    goToLedgerPage,
    loadLedgerForPrint,
  };
}
