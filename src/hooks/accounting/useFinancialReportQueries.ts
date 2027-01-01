import { useCallback } from 'react';
import { fetchJson } from '../../api';
import { QUERY_KEYS } from '../../lib/queryKeys';
import type {
  AccountLedgerReport,
  BalanceSheetReport,
  FinancialRatiosReport,
  IncomeStatementReport,
  TrialBalanceReport,
} from '../../types';
import { reportFromResponse, reportWithDrafts, useOnDemandReport, type OnDemandReportSpec } from './useOnDemandReport';
import { JOURNAL_BOOK_PAGE_SIZE, type JournalBookReport } from '../../lib/accounting/journalBook';
import { setAccountCardPage } from '../../lib/accounting/accountCard';

/**
 * گزارش‌های تب «صورت‌ها و گزارش‌های مالی» با React Query: تراز آزمایشی، صورت سود و زیان، ترازنامه، گردش حساب،
 * دفتر روزنامه و نسبت‌های مالی. همه پارامترها (سطح، بازه تاریخ، حساب، ارز) بخشی از کلید کش‌اند و هر ذخیره سند،
 * خزانه یا چک این گزارش‌ها را باطل و دوباره خوانده می‌کند. همان آدرس‌ها و پیام‌های خطای صفحه پیشین.
 */

const R = QUERY_KEYS.accounting.report;

/** v9.0.159 (TD-545): «همراه اسناد اختتامیه» (پیش‌فرض اسناد بستن سالِ روز پایان گزارش شمرده نمی‌شوند) */
export interface DraftVouchersParam {
  /** v12: «با پیش‌نویس‌ها», a preview that counts the drafts too */
  includeDrafts?: boolean;
}
/** which vouchers a report counts beside the approved ones */
export interface CountedVouchersParam extends DraftVouchersParam { includeClosing?: boolean }
export interface TrialBalanceParams extends CountedVouchersParam { level: string; startDate?: string; endDate?: string }
export interface DateRangeParams { startDate?: string; endDate?: string }
export interface IncomeStatementParams extends DateRangeParams, CountedVouchersParam {}
export interface BalanceSheetParams extends CountedVouchersParam { asOfDate?: string }
/** v11 phase 6.1ch (M13): the card is one page; the page is part of the key (`exportAll`: every row, for a print) */
export interface LedgerParams extends DraftVouchersParam { accountId: number; startDate?: string; endDate?: string; page?: number; exportAll?: boolean }
export interface RatiosParams extends CountedVouchersParam { asOfDate?: string; currency?: string }

function dateRange(params: URLSearchParams, { startDate, endDate }: DateRangeParams): URLSearchParams {
  if (startDate) params.append('startDate', startDate);
  if (endDate) params.append('endDate', endDate);
  return params;
}

function countedFlags(params: URLSearchParams, { includeClosing, includeDrafts }: CountedVouchersParam): URLSearchParams {
  if (includeClosing) params.append('includeClosing', 'true');
  if (includeDrafts) params.append('includeDrafts', 'true');
  return params;
}

/** the choices that are on, as the key and the address of a report carry them (an unticked box is no key of its own) */
export const countedChoices = ({ includeClosing, includeDrafts }: CountedVouchersParam = {}): CountedVouchersParam => ({
  includeClosing: includeClosing || undefined, includeDrafts: includeDrafts || undefined,
});

export const TRIAL_BALANCE_REPORT: OnDemandReportSpec<TrialBalanceParams, TrialBalanceReport | null> = {
  key: (p) => R('trial-balance', p),
  idleKey: R('trial-balance', { idle: true }),
  url: (p) => {
    const params = new URLSearchParams();
    params.append('level', p.level);
    return `/accounting/reports/trial-balance?${countedFlags(dateRange(params, p), p).toString()}`;
  },
  parse: reportWithDrafts<TrialBalanceReport>,
  errorText: 'خطا در دریافت تراز آزمایشی',
};

export const INCOME_STATEMENT_REPORT: OnDemandReportSpec<IncomeStatementParams, IncomeStatementReport | null> = {
  key: (p) => R('income-statement', p),
  idleKey: R('income-statement', { idle: true }),
  url: (p) => `/accounting/reports/income-statement?${countedFlags(dateRange(new URLSearchParams(), p), p).toString()}`,
  parse: reportWithDrafts<IncomeStatementReport>,
  errorText: 'خطا در دریافت صورت سود و زیان',
};

export const BALANCE_SHEET_REPORT: OnDemandReportSpec<BalanceSheetParams, BalanceSheetReport | null> = {
  key: (p) => R('balance-sheet', p),
  idleKey: R('balance-sheet', { idle: true }),
  url: (p) => {
    const params = new URLSearchParams();
    if (p.asOfDate) params.append('asOfDate', p.asOfDate);
    return `/accounting/reports/balance-sheet?${countedFlags(params, p).toString()}`;
  },
  parse: reportWithDrafts<BalanceSheetReport>,
  errorText: 'خطا در دریافت ترازنامه',
};

export const LEDGER_REPORT: OnDemandReportSpec<LedgerParams, AccountLedgerReport | null> = {
  key: (p) => R('ledger', p),
  idleKey: R('ledger', { idle: true }),
  url: (p) => {
    const params = new URLSearchParams();
    params.append('accountId', String(p.accountId));
    return `/accounting/reports/ledger?${setAccountCardPage(countedFlags(dateRange(params, p), p), p.page, p.exportAll).toString()}`;
  },
  parse: reportFromResponse<AccountLedgerReport>,
  errorText: 'خطا در دریافت گردش حساب',
};

/** v11 phase 6.1ch (M13): every row of a card (its print), read fresh each time */
export async function fetchLedgerExport(params: LedgerParams): Promise<AccountLedgerReport | null> {
  return LEDGER_REPORT.parse(await fetchJson<unknown>(LEDGER_REPORT.url({ ...params, page: undefined, exportAll: true })));
}

/** v9.0.227 (TD-561): دفتر روزنامه صفحه‌به‌صفحه؛ صفحه بخشی از کلید است */
export interface JournalBookParams extends DateRangeParams { page?: number }

export const JOURNAL_BOOK_REPORT: OnDemandReportSpec<JournalBookParams, JournalBookReport | null> = {
  key: (p) => R('journal-book', p),
  idleKey: R('journal-book', { idle: true }),
  url: (p) => {
    const params = dateRange(new URLSearchParams(), p);
    params.set('page', String(p.page ?? 1));
    params.set('limit', String(JOURNAL_BOOK_PAGE_SIZE));
    return `/accounting/reports/journal-book?${params.toString()}`;
  },
  parse: reportFromResponse<JournalBookReport>,
  errorText: 'خطا در بارگذاری دفتر روزنامه',
};

const FINANCIAL_RATIOS_REPORT: OnDemandReportSpec<RatiosParams, FinancialRatiosReport | null> = {
  key: (p) => R('financial-ratios', p),
  idleKey: R('financial-ratios', { idle: true }),
  url: (p) => {
    const params = new URLSearchParams();
    if (p.asOfDate) params.append('asOfDate', p.asOfDate);
    if (p.currency && p.currency !== 'all') params.append('currency', p.currency);
    return `/accounting/reports/financial-ratios?${countedFlags(params, p).toString()}`;
  },
  parse: reportWithDrafts<FinancialRatiosReport>,
  errorText: 'خطا در محاسبه نسبت‌های مالی',
};

/** دفتر روزنامه رسمی (تب گزارش‌ها) */
export function useJournalBookReport() {
  const report = useOnDemandReport(JOURNAL_BOOK_REPORT);
  const { run } = report;
  const fetchJournalBook = useCallback(async (startDate?: string, endDate?: string) => {
    await run({ startDate: startDate || undefined, endDate: endDate || undefined, page: 1 });
  }, [run]);
  // همان بازه آخرین اجرا، صفحه دیگر
  const lastParams = report.params;
  const goToJournalPage = useCallback(async (page: number) => {
    await run({ ...(lastParams ?? {}), page });
  }, [run, lastParams]);
  return { journalRead: report.read, journalBookData: report.data, journalLoading: report.loading, journalShown: report.shownParams, fetchJournalBook, goToJournalPage };
}

/** نسبت‌ها و سلامت مالی (تب گزارش‌ها) */
export function useFinancialRatiosReport() {
  const report = useOnDemandReport(FINANCIAL_RATIOS_REPORT);
  const { run } = report;
  const fetchFinancialRatios = useCallback(async (asOfDate?: string, currency?: string, counted?: CountedVouchersParam) => {
    await run({
      asOfDate: asOfDate || undefined,
      currency: currency && currency !== 'all' ? currency : undefined,
      ...countedChoices(counted),
    });
  }, [run]);
  return { ratiosRead: report.read, ratiosData: report.data, ratiosLoading: report.loading, ratiosShown: report.shownParams, fetchFinancialRatios };
}
