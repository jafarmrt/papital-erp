import { useEffect, lazy, Suspense } from 'react';
import { useParams, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAccounting } from '../hooks/useAccounting';
import { AccountingDashboard } from '../components/accounting/AccountingDashboard';
import { SectionErrorBoundary } from '../components/common';
import {
  Calculator,
  RefreshCw,
  Plus,
  ShieldAlert,
  Loader2
} from 'lucide-react';
import { User } from '../types';
import { canOpenPage, isSystemAdminViewer, pageAccessRule } from '../lib/permissions/pageAccess';
import { permissionTitles } from '../lib/permissions/grantBoundary';
import { treasuryFiltersFromAddress } from '../lib/treasury/treasuryAddress';
import { voucherFiltersFromAddress } from '../lib/accounting/voucherList';
import { chequeFiltersFromAddress } from '../lib/treasury/chequeList';
import { ReadNotice } from '../components/common/ListState';
import { readsTogether } from '../lib/readState';

// v4.0.30: تفکیک chunk تب‌های سنگین حسابداری — هر تب هنگام کلیک بارگذاری می‌شود
const ChartOfAccountsTab = lazy(() => import('../components/accounting/ChartOfAccountsTab').then(m => ({ default: m.ChartOfAccountsTab })));
const JournalVouchersTab = lazy(() => import('../components/accounting/JournalVouchersTab').then(m => ({ default: m.JournalVouchersTab })));
const BankAndTreasuryTab = lazy(() => import('../components/accounting/BankAndTreasuryTab').then(m => ({ default: m.BankAndTreasuryTab })));
const ChequesTab = lazy(() => import('../components/accounting/ChequesTab').then(m => ({ default: m.ChequesTab })));
const FinancialReportsTab = lazy(() => import('../components/accounting/FinancialReportsTab').then(m => ({ default: m.FinancialReportsTab })));
const FiscalYearClosingTab = lazy(() => import('../components/accounting/FiscalYearClosingTab').then(m => ({ default: m.FiscalYearClosingTab })));
const FixedAssetsTab = lazy(() => import('../components/accounting/FixedAssetsTab').then(m => ({ default: m.FixedAssetsTab })));
const AccountingLockPanel = lazy(() => import('../components/accounting/AccountingLockPanel').then(m => ({ default: m.AccountingLockPanel })));
const AccountExplorerTab = lazy(() => import('../components/accounting/AccountExplorerTab').then(m => ({ default: m.AccountExplorerTab })));
const NewVoucherModal = lazy(() => import('../components/accounting/NewVoucherModal').then(m => ({ default: m.NewVoucherModal })));
const VoucherPrintModal = lazy(() => import('../components/accounting/VoucherPrintModal').then(m => ({ default: m.VoucherPrintModal })));

interface AccountingPageProps {
  userPermissions?: { role?: string; roleName?: string; permissions: string[]; isAdmin: boolean };
  user?: User | null;
}

export function AccountingPage({ userPermissions, user }: AccountingPageProps) {
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // v12: a link to the address already open is a new visit too, so its filters are read again
  const { key: visit } = useLocation();

  const viewer = { permissions: userPermissions?.permissions, isAdmin: userPermissions?.isAdmin, role: user?.role };
  const hasPerm = (perm: string) => {
    if (isSystemAdminViewer(viewer)) return true;
    return Array.isArray(userPermissions?.permissions) && userPermissions.permissions.includes(perm) || false;
  };
  const canApproveVoucher = hasPerm('accounting.vouchers_approve');

  const validTabs = ['dashboard', 'coa', 'vouchers', 'explorer', 'treasury', 'cheques', 'fixed-assets', 'reports', 'fiscal-closing'] as const;
  type TabType = typeof validTabs[number];

  const currentTab: TabType = (tab && (validTabs as readonly string[]).includes(tab)) ? (tab as TabType) : 'dashboard';

  // v9.0.131 (TD-668): هر زبانه همان دسترسی پیوند منوی خودش در جدول یکتای pageAccess را دارد؛ «کدینگ» به تنظیمات می‌رود
  const tabRule = pageAccessRule(`/accounting/${currentTab}`);
  const isTabAllowed = currentTab === 'coa' || canOpenPage(`/accounting/${currentTab}`, viewer);

  const {
    loading,
    isSyncingBanks,
    stats,
    includeDrafts,
    setIncludeDrafts,
    reads,
    shownReports,
    askedLedger,
    accounts,
    treeAccounts,
    vouchers,
    bankAccounts,
    bankAccountOptions,
    cheques,
    customers,
    personnelList,
    trialBalance,
    incomeStatement,
    balanceSheet,
    ledgerReport,
    isNewVoucherModalOpen,
    setIsNewVoucherModalOpen,
    editingVoucher,
    setEditingVoucher,
    printingVoucher,
    setPrintingVoucher,
    refreshAll,
    fetchTrialBalance,
    fetchIncomeStatement,
    fetchBalanceSheet,
    fetchLedger,
    goToLedgerPage,
    loadLedgerForPrint,
    handleCreateAccount,
    handleUpdateAccount,
    handleDeleteAccount,
    handleSeedStandardAccounts,
    handleSaveVoucher,
    handleDeleteVoucher,
    handleReverseVoucher,
    handleCorrectVoucher,
    handleFinalizeVoucher,
    handleBatchFinalizeVouchers,
    handleBatchApproveVouchers,
    handleSetVoucherStatus,
    handleCreateBankAccount,
    handleUpdateBankAccount,
    handleDeleteBankAccount,
    handleCreateTreasuryTransaction,
    handleVoidTreasuryTransaction,
    handleCreateTreasuryTransfer,
    handleReconcileTransactions,
    handleCreateCheque,
    handleUpdateChequeStatus,
    handleDeleteCheque,
    syncAndReconcileBanks,
  // OBS-R2-105 (TD-1322): only the lists of the tab on screen are read
  } = useAccounting({ tab: currentTab, allowed: isTabAllowed });


  useEffect(() => {
    if (tab === 'coa') {
      void navigate('/settings?tab=chart_of_accounts', { replace: true });
    }
  }, [tab, navigate]);

  const handleTabChange = (newTab: string) => {
    if (newTab === 'coa') {
      void navigate('/settings?tab=chart_of_accounts');
      return;
    }
    void navigate(`/accounting/${newTab}`);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Page Header; package 9: a printed report has its own heading */}
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 sm:p-6 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-indigo-600/10 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
            <Calculator className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
              {currentTab === 'dashboard' && 'پیشخوان جامع مالی'}
              {currentTab === 'coa' && 'کدینگ و درخت حساب‌ها'}
              {currentTab === 'vouchers' && 'اسناد حسابداری'}
              {currentTab === 'explorer' && 'مرور حساب‌ها (درخت و کاردکس)'}
              {currentTab === 'treasury' && 'خزانه‌داری و حساب‌های بانکی'}
              {currentTab === 'cheques' && 'مدیریت چک‌های صیادی'}
              {currentTab === 'fixed-assets' && 'دارایی‌های ثابت'}
              {currentTab === 'reports' && 'صورت‌ها و گزارش‌های مالی'}
              {currentTab === 'fiscal-closing' && 'بستن سال مالی و اسناد اختتامیه/افتتاحیه'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {currentTab === 'fiscal-closing'
                ? 'فرایند بستن حساب‌های موقت، انتقال سود/زیان ویژه، صدور سند اختتامیه و افتتاحیه سال مالی جدید'
                : 'سامانه حسابداری دوطرفه بر پایه استاندارد ایران، دفاتر مالی، خزانه‌داری، چک‌های صیادی و تراز آزمایشی'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => refreshAll()}
            disabled={loading}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-xl transition cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>به‌روزرسانی</span>
          </button>

          {/* v11 phase 6.3b (U14): the vouchers tab has its own «ثبت سند حسابداری جدید» in its header */}
          {hasPerm('accounting.vouchers') && currentTab !== 'vouchers' && (
            <button
              onClick={() => {
                setEditingVoucher(null);
                setIsNewVoucherModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl transition shadow-md shadow-indigo-900/20 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>ثبت سند جدید</span>
            </button>
          )}
        </div>
      </div>

      {/* Permission Check Fallback */}
      {!isTabAllowed ? (
        <div className="bg-white dark:bg-slate-800 p-8 rounded-2xl border border-red-200 dark:border-red-900/40 text-center space-y-4 shadow-sm">
          <div className="w-16 h-16 bg-red-100 dark:bg-red-900/20 text-red-600 dark:text-red-400 rounded-full flex items-center justify-center mx-auto">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <h2 className="text-lg font-bold text-slate-800 dark:text-white">دسترسی محدود شده است</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            نقش کاربری شما مجوز لازم برای مشاهده این بخش مالی ({permissionTitles(tabRule && typeof tabRule.gate === 'object' ? tabRule.gate.anyOf : [])}) را ندارد. برای کسب دسترسی با مدیر سیستم تماس بگیرید.
          </p>
        </div>
      ) : (
        <SectionErrorBoundary
          resetKeys={[currentTab]}
          onReset={refreshAll}
          title="خطا در بارگذاری محتوای این بخش مالی"
          description="در پردازش یا نمایش اطلاعات این بخش خطایی رخ داده است. می‌توانید با استفاده از دکمه زیر مجدداً تلاش کنید."
        >
          {/* Main Content Area */}
          <Suspense
            fallback={
              <div className="flex items-center justify-center gap-2 py-16 text-slate-500 text-sm">
                <Loader2 className="w-5 h-5 animate-spin" />
                در حال بارگذاری بخش مالی...
              </div>
            }
          >
          {currentTab === 'dashboard' && (
            <AccountingDashboard
              stats={stats}
              reads={reads}
              recentVouchers={vouchers}
              upcomingCheques={cheques}
              onTabChange={handleTabChange}
              onOpenNewVoucher={() => {
                setEditingVoucher(null);
                setIsNewVoucherModalOpen(true);
              }}
              onOpenNewTreasury={() => handleTabChange('treasury')}
              onOpenNewCheque={() => handleTabChange('cheques')}
              canRecordVoucher={hasPerm('accounting.vouchers')}
              canRecordTreasury={hasPerm('accounting.treasury')}
              canRecordCheque={hasPerm('accounting.cheques')}
              canOpenReports={hasPerm('accounting.reports')}
              includeDrafts={includeDrafts}
              onIncludeDraftsChange={setIncludeDrafts}
            />
          )}

          {currentTab === 'coa' && (
            <ChartOfAccountsTab
              accounts={accounts}
              treeAccounts={treeAccounts}
              loading={loading}
              reads={reads}
              onRefresh={refreshAll}
              onCreateAccount={handleCreateAccount}
              onUpdateAccount={handleUpdateAccount}
              onDeleteAccount={handleDeleteAccount}
              onSeedStandardAccounts={handleSeedStandardAccounts}
            />
          )}

          {currentTab === 'vouchers' && (
            <JournalVouchersTab
              // v12: a link into the list (the drafts notice of a report) brings its filters; each visit opens the list anew
              key={visit}
              initialFilters={voucherFiltersFromAddress(searchParams)}
              accounts={accounts}
              customers={customers}
              personnelList={personnelList}
              onRefresh={refreshAll}
              onOpenNewVoucher={() => {
                setEditingVoucher(null);
                setIsNewVoucherModalOpen(true);
              }}
              onEditVoucher={v => {
                setEditingVoucher(v);
                setIsNewVoucherModalOpen(true);
              }}
              onDeleteVoucher={handleDeleteVoucher}
              onPrintVoucher={v => setPrintingVoucher(v)}
              onReverseVoucher={handleReverseVoucher}
              onCorrectVoucher={handleCorrectVoucher}
              // v10.0.27 (TD-965): تأیید، قطعی کردن و بازگشت به پیش‌نویس فقط با «تأیید و قطعی کردن سند حسابداری»
              onFinalizeVoucher={canApproveVoucher ? handleFinalizeVoucher : undefined}
              onApproveVoucher={canApproveVoucher ? (id) => handleSetVoucherStatus(id, 'approved') : undefined}
              onSetVoucherStatus={canApproveVoucher ? handleSetVoucherStatus : undefined}
              onBatchFinalizeVouchers={canApproveVoucher ? handleBatchFinalizeVouchers : undefined}
              onBatchApproveVouchers={canApproveVoucher ? handleBatchApproveVouchers : undefined}
            />
          )}

          {(currentTab === 'explorer' || currentTab === 'treasury') && (
            <ReadNotice read={readsTogether(reads.accounts, reads.bankAccounts)} title="فهرست حساب‌ها از سرور خوانده نشد" className="mb-4" />
          )}

          {currentTab === 'explorer' && (
            <AccountExplorerTab
              accounts={accounts}
              customers={customers}
              personnelList={personnelList}
              bankAccounts={bankAccounts}
              loading={loading}
              onRefresh={refreshAll}
            />
          )}

          {currentTab === 'treasury' && (
            <BankAndTreasuryTab
              key={visit}
              initialFilters={treasuryFiltersFromAddress(searchParams)}
              bankAccounts={bankAccounts}
              bankAccountsRead={reads.bankAccounts}
              customers={customers}
              personnelList={personnelList}
              accounts={accounts}
              loading={loading}
              isSyncingBanks={isSyncingBanks}
              onRefresh={refreshAll}
              onSyncAndReconcileBanks={syncAndReconcileBanks}
              onCreateBankAccount={handleCreateBankAccount}
              onUpdateBankAccount={handleUpdateBankAccount}
              onDeleteBankAccount={handleDeleteBankAccount}
              onCreateTreasuryTransaction={handleCreateTreasuryTransaction}
              onVoidTreasuryTransaction={handleVoidTreasuryTransaction}
              onCreateTreasuryTransfer={handleCreateTreasuryTransfer}
              onReconcileTransactions={handleReconcileTransactions}
            />
          )}

          {currentTab === 'cheques' && (
            <ChequesTab
              key={visit}
              initialFilters={chequeFiltersFromAddress(searchParams)}
              cheques={cheques}
              read={reads.cheques}
              bankAccounts={bankAccountOptions}
              customers={customers}
              personnelList={personnelList}
              loading={loading}
              onRefresh={refreshAll}
              onCreateCheque={handleCreateCheque}
              onUpdateStatus={handleUpdateChequeStatus}
              onDeleteCheque={handleDeleteCheque}
            />
          )}

          {currentTab === 'fixed-assets' && <FixedAssetsTab />}

          {currentTab === 'reports' && (
            <FinancialReportsTab
              accounts={accounts}
              trialBalance={trialBalance}
              incomeStatement={incomeStatement}
              balanceSheet={balanceSheet}
              ledgerReport={ledgerReport}
              loading={loading}
              reads={reads}
              shownReports={shownReports}
              askedLedger={askedLedger}
              onFetchTrialBalance={fetchTrialBalance}
              onFetchIncomeStatement={fetchIncomeStatement}
              onFetchBalanceSheet={fetchBalanceSheet}
              onFetchLedger={fetchLedger}
              onLedgerPageChange={goToLedgerPage}
              onLoadLedgerForPrint={loadLedgerForPrint}
            />
          )}

          {currentTab === 'fiscal-closing' && (
            <div className="space-y-6">
              <AccountingLockPanel />
              <FiscalYearClosingTab onPrintVoucher={v => setPrintingVoucher(v)} />
            </div>
          )}
          </Suspense>
        </SectionErrorBoundary>
      )}

      {/* New / Edit Voucher Modal — فقط هنگام باز بودن mount می‌شود تا chunk آن defer شود */}
      {isNewVoucherModalOpen && (
        <NewVoucherModal
          isOpen
          onClose={() => {
            setIsNewVoucherModalOpen(false);
            setEditingVoucher(null);
          }}
          accounts={accounts}
          customers={customers}
          personnelList={personnelList}
          onSave={handleSaveVoucher}
          editingVoucher={editingVoucher}
        />
      )}

      {/* Print Voucher Modal */}
      {printingVoucher && (
        <VoucherPrintModal
          isOpen
          voucher={printingVoucher}
          onClose={() => setPrintingVoucher(null)}
        />
      )}
    </div>
  );
}

export default AccountingPage;
