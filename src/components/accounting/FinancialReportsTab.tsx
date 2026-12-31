import { useState, useMemo, useEffect, useEffectEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { 
  BarChart3, 
  FileSpreadsheet, 
  TrendingUp, 
  Scale, 
  Printer, 
  FileText, 
  Activity, 
  ShieldCheck, 
  BookOpen,
  Users
} from 'lucide-react';
import type { 
  TrialBalanceReport, 
  IncomeStatementReport, 
  BalanceSheetReport, 
  AccountLedgerReport, 
  Account,
  TrialBalanceRow
} from '../../types';
import toast from 'react-hot-toast';
import { useFinancialRatiosReport, useJournalBookReport, type CountedVouchersParam } from '../../hooks/accounting/useFinancialReportQueries';

import { TrialBalanceView } from './reports/TrialBalanceView';
import { UncountedDraftsNotice } from './reports/UncountedDraftsNotice';
import { JournalBookView } from './reports/JournalBookView';
import { IncomeStatementView } from './reports/IncomeStatementView';
import { BalanceSheetView } from './reports/BalanceSheetView';
import { LedgerView } from './reports/LedgerView';
import { PartyLedgerReportView } from './reports/PartyLedgerReportView';
import { FinancialRatiosView } from './reports/FinancialRatiosView';
import { AccountingAuditChecklistView } from './reports/AccountingAuditChecklistView';
import { AutomationStatusView } from './reports/AutomationStatusView';
import { ProjectReportView } from './reports/ProjectReportView';
import { AsOfPrintHeader, PeriodPrintHeader, TrialBalancePrintHeader } from './reports/FinancialPrintHeader';
import { IncludeClosingToggle } from './reports/IncludeClosingToggle';
import { IncludeDraftsToggle } from './reports/IncludeDraftsToggle';
import { isDraftPreview } from '../../lib/accounting/uncountedDrafts';
import { ReportPrintHeader } from '../reports/ReportPrintHeader';
import { trialBalanceTotals } from './reports/trialBalanceTotals';
import { normalizeSearchText } from '../../lib/search/searchText';
import { accountCardPageCount } from '../../lib/accounting/accountCard';
import { usePrintSnapshot } from '../../hooks/usePrintSnapshot';
import type { ReadState } from '../../lib/readState';
import type { useAccountingReports } from '../../hooks/useAccountingReports';

interface FinancialReportsTabProps {
  accounts: Account[];
  trialBalance: TrialBalanceReport | null;
  incomeStatement: IncomeStatementReport | null;
  balanceSheet: BalanceSheetReport | null;
  ledgerReport: AccountLedgerReport | null;
  loading: boolean;
  /** the read of each report run here */
  reads: { trial: ReadState; income: ReadState; balance: ReadState; ledger: ReadState };
  /** what each of them was read for */
  shownReports?: ReturnType<typeof useAccountingReports>['shownReports'];
  onFetchTrialBalance: (level?: string, startDate?: string, endDate?: string, counted?: CountedVouchersParam) => Promise<void>;
  onFetchIncomeStatement: (startDate?: string, endDate?: string, counted?: CountedVouchersParam) => Promise<void>;
  onFetchBalanceSheet: (asOfDate?: string, counted?: CountedVouchersParam) => Promise<void>;
  onFetchLedger: (accountId: number, startDate?: string, endDate?: string, includeDrafts?: boolean) => Promise<void>;
  /** v11 phase 6.1ch (M13): another page of the card on screen */
  onLedgerPageChange: (page: number) => Promise<void>;
  /** v11 phase 6.1ch (M13): every row of the card on screen, for its print */
  onLoadLedgerForPrint?: () => Promise<AccountLedgerReport | null>;
}

/** v10.1.10 (D-03): شناسه طرف حساب از نشانی («صورت‌حساب» گزارش سن مطالبات)؛ هر چیز جز عدد صحیح مثبت نادیده گرفته می‌شود */
function positiveIdParam(value: string | null): number | undefined {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

export function FinancialReportsTab({
  accounts,
  trialBalance,
  incomeStatement,
  balanceSheet,
  ledgerReport,
  loading,
  reads,
  shownReports,
  onFetchTrialBalance,
  onFetchIncomeStatement,
  onFetchBalanceSheet,
  onFetchLedger,
  onLedgerPageChange,
  onLoadLedgerForPrint,
}: FinancialReportsTabProps) {
  const [searchParams] = useSearchParams();
  const validSubTabs = ['trial_balance', 'party_ledger', 'journal_book', 'income_statement', 'balance_sheet', 'ledger', 'ratios', 'audit', 'automation', 'project'] as const;

  // Navigation
  type ReportSubTab = typeof validSubTabs[number];
  const [activeSubTab, setActiveSubTab] = useState<ReportSubTab>(() => {
    const sub = searchParams.get('subTab');
    if (sub && (validSubTabs as readonly string[]).includes(sub)) {
      return sub as ReportSubTab;
    }
    return 'trial_balance';
  });

  useEffect(() => {
    const sub = searchParams.get('subTab');
    if (sub && (validSubTabs as readonly string[]).includes(sub) && sub !== activeSubTab) {
      setActiveSubTab(sub as ReportSubTab);
    }
  }, [searchParams]);

  // Filter States
  const [trialLevel, setTrialLevel] = useState<'all' | 'group' | 'general' | 'subsidiary' | 'detailed'>('all');
  const [trialCols, setTrialCols] = useState<'2' | '4' | '6' | '8'>('4');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  // v9.0.116 (TD-566): هر صورت تاریخ خودش را دارد (ISO)؛ ترازنامه و نسبت‌ها «تا تاریخ»، سود و زیان دوره خودش را
  const [balanceAsOfDate, setBalanceAsOfDate] = useState('');
  const [ratiosAsOfDate, setRatiosAsOfDate] = useState('');
  /** v12: the chosen currency of the ratios, empty = all; the page, its tab button and «همراه اسناد اختتامیه» ask for the same one */
  const [ratiosCurrency, setRatiosCurrency] = useState<string>();
  const [incomePeriod, setIncomePeriod] = useState({ startDate: '', endDate: '' });
  // v9.0.159 (TD-545): «همراه اسناد اختتامیه» برای تراز آزمایشی، سود و زیان، ترازنامه و نسبت‌ها؛ v12: «با پیش‌نویس‌ها» also for
  // the account card and the projects. One choice for the page, so a number and the card behind it count the same vouchers
  const [counted, setCounted] = useState({ includeClosing: false, includeDrafts: false });
  const [tableSearch, setTableSearch] = useState('');
  const [selectedLedgerAccountId, setSelectedLedgerAccountId] = useState<number | ''>('');

  /** the period of the rows on screen, for the headings; the date fields may have changed since */
  const periodOf = (read?: { startDate?: string; endDate?: string } | null) => ({ startDate: read?.startDate ?? '', endDate: read?.endDate ?? '' });

  const shownTrialLevel = (shownReports?.trial?.level as typeof trialLevel | undefined) ?? trialLevel;

  // Expand / Collapse state for tree view
  const [, setExpandedNodes] = useState<Record<string, boolean>>({});

  // دفتر روزنامه و نسبت‌های مالی با React Query: بازه تاریخ/ارز بخشی از کلید است، پس پاسخ دیررس پارامترهای
  // قدیمی جای نتیجه تازه را نمی‌گیرد و درخواست با بسته شدن تب لغو می‌شود (P3-8)
  const journalBook = useJournalBookReport();
  const ratios = useFinancialRatiosReport();
  const { journalBookData, journalLoading, journalRead, journalShown } = journalBook;
  const { ratiosData, ratiosLoading, ratiosRead, ratiosShown } = ratios;

  // Initial fetch of the trial balance, once when the tab opens; the filter controls fetch again after that
  // (10.3, ARCH review finding 4: an effect event, so a new fetch function from the page never fetches over the chosen filters)
  const fetchFirstTrialBalance = useEffectEvent(() => onFetchTrialBalance(trialLevel, startDate || undefined, endDate || undefined));
  useEffect(() => {
    void fetchFirstTrialBalance();
  }, []);

  const handleApplyTrialFilter = (newLevel?: 'all' | 'group' | 'general' | 'subsidiary' | 'detailed', choice = counted) => {
    const levelToFetch = newLevel || trialLevel;
    if (newLevel) setTrialLevel(newLevel);
    void onFetchTrialBalance(levelToFetch, startDate || undefined, endDate || undefined, choice);
  };

  const handleApplyIncomeFilter = (period = incomePeriod, choice = counted) => {
    void onFetchIncomeStatement(period.startDate || undefined, period.endDate || undefined, choice);
  };

  const handleIncomePeriodChange = (period: { startDate: string; endDate: string }) => {
    setIncomePeriod(period);
    handleApplyIncomeFilter(period);
  };

  const handleApplyBalanceSheetFilter = (date = balanceAsOfDate, choice = counted) => {
    void onFetchBalanceSheet(date || undefined, choice);
  };

  const handleBalanceAsOfDateChange = (iso: string) => {
    setBalanceAsOfDate(iso);
    handleApplyBalanceSheetFilter(iso);
  };

  const fetchLedger = (accountId: number, from?: string, to?: string, choice = counted) => {
    void onFetchLedger(accountId, from || undefined, to || undefined, choice.includeDrafts);
  };

  /** the card of the chosen account (or the one on screen) again, by this choice of drafts */
  const refreshLedger = (choice = counted) => {
    const shown = shownReports?.ledger;
    const accountId = Number(selectedLedgerAccountId) || shown?.accountId;
    if (!accountId) return;
    const period = shown?.accountId === accountId ? shown : { startDate, endDate };
    fetchLedger(accountId, period.startDate, period.endDate, choice);
  };

  const handleOpenLedger = () => {
    setActiveSubTab('ledger');
    // the box may have changed on another report since the card was read
    if (shownReports?.ledger && Boolean(shownReports.ledger.includeDrafts) !== counted.includeDrafts) refreshLedger();
  };

  const handleApplyLedgerFilter = () => {
    if (!selectedLedgerAccountId) {
      toast.error('لطفاً یک حساب برای مشاهده گردش انتخاب کنید');
      return;
    }
    fetchLedger(Number(selectedLedgerAccountId), startDate, endDate);
  };

  const fetchJournalBook = () => {
    void journalBook.fetchJournalBook(startDate, endDate);
  };

  const fetchFinancialRatios = (currency?: string, date = ratiosAsOfDate, choice = counted) => {
    setRatiosCurrency(currency);
    void ratios.fetchFinancialRatios(date, currency, choice);
  };

  // v12: the drafts the open report leaves out, or holds as a preview, as its own answer says; the projects show their own
  const shownDrafts = activeSubTab === 'trial_balance' ? trialBalance?.drafts
    : activeSubTab === 'income_statement' ? incomeStatement?.drafts
    : activeSubTab === 'balance_sheet' ? balanceSheet?.drafts
    : activeSubTab === 'ratios' ? ratiosData?.drafts
    : null;

  const showsDraftsToggle = activeSubTab === 'ledger' || activeSubTab === 'project';
  const showsClosingToggle = activeSubTab === 'trial_balance' || activeSubTab === 'income_statement'
    || activeSubTab === 'balance_sheet' || activeSubTab === 'ratios';

  const handleCountedChange = (change: CountedVouchersParam) => {
    const choice = { ...counted, ...change };
    setCounted(choice);
    if (activeSubTab === 'trial_balance') handleApplyTrialFilter(undefined, choice);
    else if (activeSubTab === 'income_statement') handleApplyIncomeFilter(incomePeriod, choice);
    else if (activeSubTab === 'balance_sheet') handleApplyBalanceSheetFilter(balanceAsOfDate, choice);
    else if (activeSubTab === 'ratios') fetchFinancialRatios(ratiosCurrency, ratiosAsOfDate, choice);
    else if (activeSubTab === 'ledger') refreshLedger(choice);
  };

  // v11 phase 6.1ch (M13): a card of several pages prints every row, not only the page on screen
  const ledgerPrint = usePrintSnapshot<AccountLedgerReport>(activeSubTab === 'ledger' ? ledgerReport : null);
  const handlePrint = async () => {
    if (activeSubTab === 'ledger' && ledgerReport && onLoadLedgerForPrint && accountCardPageCount(ledgerReport) > 1) {
      const printed = await ledgerPrint.start(onLoadLedgerForPrint).catch(() => false);
      if (!printed) toast.error('همه ردیف‌های کارت حساب برای چاپ گرفته نشد؛ دوباره تلاش کنید.');
      return;
    }
    window.print();
  };

  const expandAll = () => {
    const allExp: Record<string, boolean> = {};
    safeTrialRows.forEach(r => {
      allExp[r.code] = true;
    });
    setExpandedNodes(allExp);
  };

  const collapseAll = () => {
    setExpandedNodes({});
  };

  const safeTrialRows: TrialBalanceRow[] = Array.isArray(trialBalance?.rows) 
    ? trialBalance.rows 
    : (Array.isArray(trialBalance) ? trialBalance : []);

  // Filtered rows for live search
  const filteredTrialRows = useMemo(() => {
    if (!tableSearch.trim()) return safeTrialRows;
    // review of #406 (U21): codes are shown in Persian digits, so a code typed in Persian digits is found too
    const q = normalizeSearchText(tableSearch);
    return safeTrialRows.filter(r => normalizeSearchText(r.code).includes(q) || normalizeSearchText(r.name).includes(q));
  }, [safeTrialRows, tableSearch]);

  // جمع ستون‌های تراز آزمایشی با FinancialDecimal (OBS-R1-53)، نه `Number` و `+=`
  const trialTotals = useMemo(() => trialBalanceTotals(safeTrialRows, shownTrialLevel), [safeTrialRows, shownTrialLevel]);

  // Navigate to Ledger for specific account
  const handleDrillDownToLedger = (accountId: number) => {
    setSelectedLedgerAccountId(accountId);
    setActiveSubTab('ledger');
    fetchLedger(accountId, startDate, endDate);
  };

  return (
    <div className="space-y-6">
      {/* Header & Sub-Tab Navigation */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm no-print">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-50 dark:bg-indigo-950/50 rounded-xl text-indigo-600 dark:text-indigo-400">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white text-lg">مرکز گزارشات و صورت‌های مالی استاندارد</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                تراز آزمایشی در ۴ سطح کدینگ (گروه، کل، معین، تفصیلی)، دفاتر روزنامه و کل، صورت سود و زیان، ترازنامه و شاخص‌های مالی
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(showsClosingToggle || showsDraftsToggle) && <IncludeDraftsToggle checked={counted.includeDrafts} onChange={includeDrafts => handleCountedChange({ includeDrafts })} />}
          {showsClosingToggle && <IncludeClosingToggle checked={counted.includeClosing} onChange={includeClosing => handleCountedChange({ includeClosing })} />}
          <button
            onClick={() => { void handlePrint(); }}
            // the export of a card asks for the last account chosen, so it waits until that account is on screen
            disabled={ledgerPrint.loading || (activeSubTab === 'ledger' && loading)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-xl transition"
          >
            <Printer className="w-4 h-4" />
            <span>چاپ گزارش فعال</span>
          </button>
        </div>
      </div>

      {/* Report Sub-Tabs Nav */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-700 pb-2 no-print overflow-x-auto">
        <button
          onClick={() => { setActiveSubTab('trial_balance'); handleApplyTrialFilter(); }}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition whitespace-nowrap ${
            activeSubTab === 'trial_balance'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Scale className="w-4 h-4" />
          <span>تراز آزمایشی (۴ سطحی)</span>
        </button>

        <button
          onClick={() => setActiveSubTab('party_ledger')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition whitespace-nowrap ${
            activeSubTab === 'party_ledger'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>صورت‌حساب طرف‌حساب (گردش اشخاص)</span>
        </button>

        <button
          onClick={() => { setActiveSubTab('journal_book'); fetchJournalBook(); }}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition whitespace-nowrap ${
            activeSubTab === 'journal_book'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <BookOpen className="w-4 h-4" />
          <span>دفتر روزنامه رسمی</span>
        </button>

        <button
          onClick={() => { setActiveSubTab('income_statement'); handleApplyIncomeFilter(); }}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition whitespace-nowrap ${
            activeSubTab === 'income_statement'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <TrendingUp className="w-4 h-4" />
          <span>صورت سود و زیان</span>
        </button>

        <button
          onClick={() => { setActiveSubTab('balance_sheet'); handleApplyBalanceSheetFilter(); }}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition whitespace-nowrap ${
            activeSubTab === 'balance_sheet'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>ترازنامه اساسی</span>
        </button>

        <button
          onClick={handleOpenLedger}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition whitespace-nowrap ${
            activeSubTab === 'ledger'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>دفاتر کل و معین</span>
        </button>

        <button
          onClick={() => { setActiveSubTab('ratios'); fetchFinancialRatios(ratiosCurrency); }}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition whitespace-nowrap ${
            activeSubTab === 'ratios'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Activity className="w-4 h-4" />
          <span>نسبت‌ها و سلامت مالی</span>
        </button>

        {/* V10-6.1: وضعیت اتوماسیون اسناد */}
        <button
          onClick={() => setActiveSubTab('automation')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition whitespace-nowrap ${
            activeSubTab === 'automation'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>وضعیت صدور خودکار اسناد</span>
        </button>

        {/* V10-6.1: گزارش حسابداری پروژه‌ها */}
        <button
          onClick={() => setActiveSubTab('project')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition whitespace-nowrap ${
            activeSubTab === 'project'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>گزارش پروژه‌ها</span>
        </button>

        <button
          onClick={() => setActiveSubTab('audit')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition whitespace-nowrap ${
            activeSubTab === 'audit'
              ? 'bg-amber-600 text-white shadow-sm'
              : 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>بازرس سلامت مالی و ممیزی دفاتر</span>
        </button>
      </div>

      {activeSubTab === 'trial_balance' && <TrialBalancePrintHeader columns={trialCols} level={shownTrialLevel} period={periodOf(shownReports?.trial)} includeClosing={Boolean(shownReports?.trial?.includeClosing)} includeDrafts={isDraftPreview(shownDrafts)} search={tableSearch} />}
      {activeSubTab === 'journal_book' && <PeriodPrintHeader wide title="دفتر روزنامه" period={periodOf(journalShown)} page={journalBookData} />}
      {activeSubTab === 'income_statement' && <PeriodPrintHeader title="صورت سود و زیان" period={periodOf(shownReports?.income)} includeClosing={Boolean(shownReports?.income?.includeClosing)} includeDrafts={isDraftPreview(shownDrafts)} />}
      {activeSubTab === 'balance_sheet' && <AsOfPrintHeader title="ترازنامه" asOfDate={shownReports?.balance?.asOfDate ?? ''} includeClosing={Boolean(shownReports?.balance?.includeClosing)} includeDrafts={isDraftPreview(shownDrafts)} />}
      {activeSubTab === 'ledger' && <PeriodPrintHeader wide title="دفتر حساب" account={accounts.find(a => a.id === shownReports?.ledger?.accountId)} period={periodOf(shownReports?.ledger)} includeDrafts={Boolean(shownReports?.ledger?.includeDrafts)} />}
      {activeSubTab === 'ratios' && <AsOfPrintHeader title="نسبت‌ها و سلامت مالی" asOfDate={ratiosData?.drafts ? ratiosData.drafts.endDate : ratiosShown?.asOfDate ?? ''} currency={ratiosShown?.currency ?? ''} includeClosing={Boolean(ratiosShown?.includeClosing)} includeDrafts={isDraftPreview(shownDrafts)} />}
      {activeSubTab === 'audit' && <ReportPrintHeader title="بازرس سلامت مالی و ممیزی دفاتر" meta={[]} />}
      {activeSubTab === 'automation' && <ReportPrintHeader title="وضعیت صدور خودکار اسناد" meta={[]} />}

      <UncountedDraftsNotice
        drafts={shownDrafts}
        missingFrom="در این گزارش"
        remark={activeSubTab === 'income_statement' ? 'از این‌ها فقط سندهایی که ردیف درآمد، بهای تمام‌شده یا هزینه دارند، سود و زیان را تغییر می‌دهند.' : undefined}
      />

      {/* 1. TRIAL BALANCE TAB */}
      {activeSubTab === 'trial_balance' && (
        <TrialBalanceView
          trialLevel={trialLevel}
          trialCols={trialCols}
          startDate={startDate}
          endDate={endDate}
          period={periodOf(shownReports?.trial)}
          shownLevel={shownTrialLevel}
          tableSearch={tableSearch}
          loading={loading}
          read={reads.trial}
          filteredTrialRows={filteredTrialRows}
          trialTotals={trialTotals}
          onApplyTrialFilter={handleApplyTrialFilter}
          setTrialCols={setTrialCols}
          setStartDate={setStartDate}
          setEndDate={setEndDate}
          setTableSearch={setTableSearch}
          onFetchTrialBalance={(level, from, to) => onFetchTrialBalance(level, from, to, counted)}
          expandAll={expandAll}
          collapseAll={collapseAll}
          onDrillDownToLedger={handleDrillDownToLedger}
        />
      )}

      {/* 2. PARTY LEDGER TAB (V3 Phase 3) */}
      {activeSubTab === 'party_ledger' && (
        <PartyLedgerReportView 
          initialPartyType={searchParams.get('partyType') || undefined}
          initialPartyId={positiveIdParam(searchParams.get('partyId'))}
        />
      )}

      {/* 3. JOURNAL BOOK TAB */}
      {activeSubTab === 'journal_book' && (
        <JournalBookView
          journalLoading={journalLoading}
          read={journalRead}
          journalBookData={journalBookData}
          onFetchJournalBook={fetchJournalBook}
          onPageChange={(page) => { void journalBook.goToJournalPage(page); }}
        />
      )}

      {/* 3. INCOME STATEMENT TAB */}
      {activeSubTab === 'income_statement' && (
        <IncomeStatementView
          read={reads.income}
          incomeStatement={incomeStatement}
          startDate={incomePeriod.startDate}
          endDate={incomePeriod.endDate}
          onPeriodChange={handleIncomePeriodChange}
          onApplyIncomeFilter={() => handleApplyIncomeFilter()}
        />
      )}

      {/* 4. BALANCE SHEET TAB */}
      {activeSubTab === 'balance_sheet' && (
        <BalanceSheetView
          read={reads.balance}
          balanceSheet={balanceSheet}
          asOfDate={balanceAsOfDate}
          onAsOfDateChange={handleBalanceAsOfDateChange}
          onApplyBalanceSheetFilter={() => handleApplyBalanceSheetFilter()}
        />
      )}

      {/* 5. LEDGER TAB */}
      {activeSubTab === 'ledger' && (
        <LedgerView
          accounts={accounts}
          ledgerReport={ledgerPrint.data ?? ledgerReport}
          read={reads.ledger}
          shownAccountId={shownReports?.ledger?.accountId}
          selectedLedgerAccountId={selectedLedgerAccountId}
          setSelectedLedgerAccountId={setSelectedLedgerAccountId}
          onApplyLedgerFilter={handleApplyLedgerFilter}
          onFetchLedger={fetchLedger}
          draftsCounted={Boolean(shownReports?.ledger?.includeDrafts)}
          onPageChange={(page) => { void onLedgerPageChange(page); }}
          loading={loading}
          startDate={startDate}
          endDate={endDate}
        />
      )}

      {/* 6. FINANCIAL RATIOS TAB */}
      {activeSubTab === 'ratios' && (
        <FinancialRatiosView
          read={ratiosRead}
          ratiosData={ratiosData}
          onFetchFinancialRatios={fetchFinancialRatios}
          currency={ratiosCurrency}
          asOfDate={ratiosAsOfDate}
          onAsOfDateChange={setRatiosAsOfDate}
          loading={ratiosLoading}
        />
      )}

      {/* 7. ACCOUNTING MODULE AUDIT TAB */}
      {activeSubTab === 'audit' && (
        <AccountingAuditChecklistView />
      )}

      {/* 8. AUTOMATION STATUS (V10-6.1) */}
      {activeSubTab === 'automation' && (
        <AutomationStatusView />
      )}

      {/* 9. PROJECT REPORT (V10-6.1) */}
      {activeSubTab === 'project' && (
        <ProjectReportView includeDrafts={counted.includeDrafts} />
      )}
    </div>
  );
}
