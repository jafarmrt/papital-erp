import type { VoucherSourceKind } from '../lib/accounting/voucherSource';
import type { UncountedDrafts } from '../lib/accounting/uncountedDrafts';
import type { OpenBalance } from '../lib/reports/openBalance';
import type { BankSyncStatus } from '../lib/treasury/bankSyncStatus';
export type AccountLevel = 'group' | 'general' | 'subsidiary' | 'detailed';
export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense' | 'cost_of_sales';
export type AccountNature = 'debit' | 'credit' | 'both';

export interface Account {
  id: number;
  /** in the chart of accounts; a pick list carries none */
  version?: number;
  code: string;
  name: string;
  level: AccountLevel;
  parentId?: number | null;
  parent_id?: number | null;
  accountType: AccountType;
  account_type?: AccountType;
  nature: AccountNature;
  description?: string | null;
  isSystem?: number | null;
  is_system?: number | null;
  isActive?: number | null;
  is_active?: number | null;
  isDeleted?: number | null;
  is_deleted?: number | null;
  createdAt?: string | null;
  // Computed balance for tree/reports
  totalDebit?: number;
  totalCredit?: number;
  balance?: number;
  children?: Account[];
}

export type VoucherType = 'general' | 'opening' | 'closing' | 'sales' | 'purchase' | 'treasury' | 'payroll' | 'adjustment' | 'settlement';

export interface FinancialAttachment {
  id: string;
  name: string;
  url: string; // Base64 compressed image data or link
  size?: number;
  type?: string;
  title?: string;
  uploadedAt?: string;
  uploadedBy?: string;
  fileName?: string;
  fileType?: string;
  dataUrl?: string;
}

export type VoucherStatus = 'draft' | 'approved' | 'permanent';

export interface JournalVoucherItem {
  id?: number;
  voucherId?: number;
  voucher_id?: number;
  accountId: number;
  account_id?: number;
  accountCode?: string | null;
  accountName?: string | null;
  accountLevel?: string | null;
  rowOrder?: number;
  row_order?: number;
  detailedType?: 'none' | 'customer' | 'personnel' | 'project' | 'bank_account' | 'other' | 'supplier' | string | null;
  detailed_type?: 'none' | 'customer' | 'personnel' | 'project' | 'bank_account' | 'other' | 'supplier' | string | null;
  detailedId?: number | null;
  detailed_id?: number | null;
  detailedName?: string | null;
  detailed_name?: string | null;
  debit: number;
  credit: number;
  currency?: string | null;
  exchangeRate?: number | null;
  exchange_rate?: number | null;
  description?: string | null;
  /** v12: the part of the business an expense row was for; empty = «عمومی» */
  costCenterId?: number | null;
  costCenterName?: string | null;
}

export interface JournalVoucher {
  id: number;
  voucherNumber: number;
  voucher_number?: number;
  manualVoucherNumber?: string | null;
  manual_voucher_number?: string | null;
  date: string;
  voucherType: VoucherType;
  voucher_type?: VoucherType;
  status: VoucherStatus;
  totalDebit: number;
  total_debit?: number;
  totalCredit: number;
  total_credit?: number;
  description: string;
  referenceModule?: 'manual' | 'invoice' | 'payroll' | 'cheque' | 'treasury' | 'inventory' | string | null;
  reference_module?: 'manual' | 'invoice' | 'payroll' | 'cheque' | 'treasury' | 'inventory' | string | null;
  referenceId?: number | null;
  reference_id?: number | null;
  referenceNumber?: string | null;
  reference_number?: string | null;
  /** v7.0.31 (TD-193): سند انبار/فاکتور مبدأ اسناد صادرشده توسط VoucherSync */
  sourceDocumentId?: number | null;
  /** TD-242: فیش حقوقی مبدأ سند صادرشده توسط VoucherSync برای فیش */
  sourcePayrollId?: number | null;
  /** v9.0.159 (TD-545): سال مالی‌ای که «بستن سال مالی» این سند اختتامیه یا افتتاحیه را برایش صادر کرده است */
  sourceFiscalYear?: number | null;
  /** v9.0.294 (TD-552، ت۸): منشأ سند خودکار (یا منشأ سندی که این سند برگشت آن است)؛ null برای سند دستی */
  sourceKind?: VoucherSourceKind | null;
  /** v10.0.x (TD-1239): شماره سند برگشت فعال این سند (ابطال یا ابطال برای بازثبت)؛ null وقتی برگشت نخورده است */
  reversedByVoucherNumber?: string | null;
  /** v12: that reversal is still a draft, so this voucher stays in the books until it is approved */
  reversalPending?: boolean;
  /** v10.1.11 (TD-1263): the voucher's workflow is running; its status moves only through the workflow steps */
  inWorkflow?: boolean;
  /** v12 request 23: the number of its sales invoice while that waits for its own approval; the voucher is not approved until then */
  awaitingInvoice?: string | null;
  /** v11 phase 6.1b (M3): why this manual voucher posts on a control account; empty for every other voucher */
  controlReason?: string;
  /** v9.0.295 (TD-555): نسخه سند برای ویرایش هم‌زمان (۴۰۹ OCC_CONFLICT) */
  version?: number;
  currency?: string | null;
  createdById?: number | null;
  created_by_id?: number | null;
  createdByUsername?: string | null;
  created_by_username?: string | null;
  /** TD-1230: the maker's full name (`users.full_name`), shown in the voucher list */
  createdByName?: string | null;
  /** TD-1231: the last editor of a manual voucher (maker-checker, TD-965) */
  updatedById?: number | null;
  approvedById?: number | null;
  approved_by_id?: number | null;
  isDeleted?: number | null;
  is_deleted?: number | null;
  createdAt?: string | null;
  created_at?: string | null;
  items?: JournalVoucherItem[];
  attachments?: FinancialAttachment[];
}

export type BankAccountType = 'bank' | 'cash' | 'pos' | 'petty_cash';

/**
 * v9.0.97 (TD-505): یک حساب خزانه در فهرست انتخاب فرم‌ها (`GET /accounting/bank-accounts/options`)؛ بی شماره حساب،
 * کارت، شبا و مانده
 */
export interface BankAccountOption {
  id: number;
  code: string;
  title: string;
  type: BankAccountType;
  bankName: string | null;
  currency: string;
  hasLedgerAccount: boolean;
}

export interface BankAccount {
  id: number;
  code: string;
  title: string;
  type: BankAccountType;
  bankName?: string | null;
  bank_name?: string | null;
  accountNumber?: string | null;
  account_number?: string | null;
  shebaNumber?: string | null;
  sheba_number?: string | null;
  cardNumber?: string | null;
  card_number?: string | null;
  branch?: string | null;
  initialBalance?: number | null;
  initial_balance?: number | null;
  currentBalance?: number | null;
  current_balance?: number | null;
  ledgerBalance?: number;
  treasuryBalance?: number;
  totalDebit?: number;
  totalCredit?: number;
  discrepancy?: number;
  syncStatus?: BankSyncStatus;
  currency?: string | null;
  accountId?: number | null;
  account_id?: number | null;
  accountName?: string | null;
  accountCode?: string | null;
  isActive?: number | null;
  is_active?: number | null;
  notes?: string | null;
  /** 10.3 package 4 (OBS-R1-65): «تاریخ آغاز حساب», ISO; '' for an account defined before it */
  openingDate?: string | null;
  /** the opening voucher is issued (any status) */
  openingVoucherIssued?: boolean;
  /** v11 phase 3.1 (M2): the opening voucher is approved, so the start date no longer changes (a draft moves with it) */
  openingDateLocked?: boolean;
  /** v12: «نرخ روز آغاز» of a foreign account, rials per unit; null for a rial account or when it is not recorded */
  openingExchangeRate?: number | null;
  /**
   * v12: what the approved vouchers of a foreign account's opening balance hold, foreign amount, rial value and rates, and
   * whether they are at the stored rate once the waiting vouchers are approved; null without one
   */
  openingApproved?: { amount: number; rial: number; rates: number[]; atStoredRate: boolean } | null;
  createdAt?: string | null;
  isDeleted?: number | null;
  is_deleted?: number | null;
  version?: number | null;
}

export interface BankReconciliationReport {
  syncedCount: number;
  discrepantCount: number;
  /** v10.1.63 (OBS-PR-11) */
  pendingApprovalCount?: number;
  unlinkedCount: number;
  /** v12: the rial accounts only; the other currencies are in `totalsByCurrency` */
  totalCashAndBankLedger: number;
  totalCashAndBankTreasury: number;
  totalDiscrepancy: number;
  totalsByCurrency?: { currency: string; ledger: number; treasury: number; discrepancy: number; pendingApproval?: number }[];
  accounts: {
    id: number;
    code: string;
    title: string;
    type: BankAccountType;
    currency?: string;
    accountCode?: string;
    accountName?: string;
    initialBalance: number;
    ledgerBalance: number;
    treasuryBalance: number;
    currentBalance: number;
    totalDebit: number;
    totalCredit: number;
    discrepancy: number;
    syncStatus: BankSyncStatus;
    notes?: string;
  }[];
}

export type ChequeType = 'received' | 'paid';
export type ChequeStatus = 'received' | 'in_treasury' | 'in_collection' | 'passed' | 'bounced' | 'returned' | 'spent' | 'in_safe';

export interface ChequeStatusHistory {
  date: string;
  status: ChequeStatus;
  user: string;
  notes?: string;
  description?: string;
  voucherNumber?: number;
  /** v12: on a clearing step, the treasury account the cheque had before it (null: none), which an undo gives back */
  previousBankAccountId?: number | null;
  /** v12: a step that took a clearing back: the day and the account of that clearing (`chequeClearingUndo.ts`) */
  undone?: { date: string; bankAccountId: number; bankAccountTitle: string };
}

export interface Cheque {
  id: number;
  type: ChequeType;
  chequeNumber: string;
  cheque_number?: string;
  sayadNumber?: string | null;
  sayad_number?: string | null;
  bankName: string;
  bank_name?: string;
  branch?: string | null;
  issueDate: string;
  issue_date?: string;
  dueDate: string;
  due_date?: string;
  amount: number;
  currency?: string | null;
  partyType?: 'customer' | 'personnel' | 'supplier' | 'other' | string | null;
  party_type?: 'customer' | 'personnel' | 'supplier' | 'other' | string | null;
  partyId?: number | null;
  party_id?: number | null;
  partyName: string;
  party_name?: string;
  status: ChequeStatus;
  drawerName?: string | null;
  drawer_name?: string | null;
  payeeName?: string | null;
  payee_name?: string | null;
  bankAccountId?: number | null;
  bank_account_id?: number | null;
  bankAccountTitle?: string | null;
  /** closing sweep (#291 review): the type of the cheque's own treasury account */
  bankAccountType?: string | null;
  voucherId?: number | null;
  voucher_id?: number | null;
  description?: string | null;
  statusHistory?: ChequeStatusHistory[];
  status_history?: ChequeStatusHistory[];
  attachments?: FinancialAttachment[];
  createdAt?: string | null;
  isDeleted?: number | null;
  is_deleted?: number | null;
  /** v11 phase 6.1t (M11): what the cheque settles on documents, in parts (0 when it is all on account) */
  allocatedAmount?: number;
  /** v12: sent back by «لغو وصول», so it never takes back another clearing than the one on the screen */
  version?: number;
  /** v12: matched with the bank's statement */
  reconciled?: number | null;
}

export interface TreasuryTransaction {
  id: number;
  transactionNumber: string;
  transaction_number?: string;
  type: 'receipt' | 'payment';
  date: string;
  method: 'cash' | 'bank_transfer' | 'pos' | 'cheque';
  amount: number;
  currency?: string | null;
  exchangeRate?: number | null;
  exchange_rate?: number | null;
  /** v12: a rial row that settles a foreign balance: the currency, the rials per unit and the units (`foreignSettlement.ts`) */
  settlementCurrency?: string | null;
  settlementRate?: number | null;
  settlementAmount?: number | null;
  bankAccountId?: number | null;
  bank_account_id?: number | null;
  bankAccountTitle?: string | null;
  partyType?: 'customer' | 'personnel' | 'supplier' | 'other' | string | null;
  party_type?: 'customer' | 'personnel' | 'supplier' | 'other' | string | null;
  partyId?: number | null;
  party_id?: number | null;
  partyName: string;
  party_name?: string;
  trackingNumber?: string | null;
  tracking_number?: string | null;
  voucherId?: number | null;
  voucher_id?: number | null;
  chequeId?: number | null;
  cheque_id?: number | null;
  documentId?: number | null;
  document_id?: number | null;
  payrollId?: number | null;
  payroll_id?: number | null;
  // V1.4.0: ابطال با سند معکوس
  reversalOfId?: number | null;
  reversal_of_id?: number | null;
  // V1.5.0: هویت ثبت‌کننده
  createdById?: number | null;
  created_by_id?: number | null;
  creatorName?: string | null;
  // V1.6.0: آشتی‌سنجی بانکی
  reconciled?: number | null;
  reconciledAt?: string | null;
  reconciledBatch?: string | null;
  /** v9.0.102 (TD-509): مانده حساب پس از این ردیف (فقط در صفحه‌ای که با فیلتر یک حساب خوانده شده است) */
  runningBalance?: number | null;
  // v9.0.82 (TD-507): هدف دریافت و پرداخت پرسنل و سرفصل طرف مقابلی که کاربر برای «متفرقه» و «سایر» انتخاب کرده است
  purpose?: string | null;
  contraAccountId?: number | null;
  contraAccountName?: string | null;
  description?: string | null;
  status?: 'completed' | 'voided' | 'cancelled' | string | null;
  attachments?: FinancialAttachment[];
  createdAt?: string | null;
  isDeleted?: number | null;
  is_deleted?: number | null;
  /** v10.1.32 (D-16): number of expense lines when the row is a petty cash expense statement */
  pettyCashLineCount?: number;
  /** v11 phase 6.1t (M11): what the receipt or payment settles on documents, in parts (0 when none) */
  allocatedAmount?: number;
}

/** v10.1.32 (D-16): one line of a petty cash expense statement (`GET /accounting/treasury/:id/petty-cash-lines`) */
export interface PettyCashExpenseLine {
  lineNo: number;
  accountId: number;
  accountCode: string;
  accountName: string;
  amount: number;
  description: string;
  sellerName: string;
  invoiceNumber: string;
  /** v11 tool 5: the production project of the line, or null */
  projectId: number | null;
  projectTitle: string;
}

export interface TrialBalanceRow {
  accountId: number;
  code: string;
  name: string;
  level: AccountLevel;
  parentId?: number | null;
  parentCode?: string;
  parentName?: string;
  accountType: AccountType;
  nature: AccountNature;
  initialDebit?: number;
  initialCredit?: number;
  debitTurnover: number;
  creditTurnover: number;
  totalDebit: number;
  totalCredit: number;
  debitBalance: number;
  creditBalance: number;
  preClosingDebit?: number;
  preClosingCredit?: number;
  closingDebit?: number;
  closingCredit?: number;
  /** Detail of a level-4 row (v10.0.267, OBS-R1-45): its type, entity id and display name, read by the fiscal-year closing */
  detailedType?: string;
  detailedId?: number | null;
  detailedName?: string;
}

export interface TrialBalanceReport {
  rows: TrialBalanceRow[];
  drafts?: UncountedDrafts;
}

// v9.0.114 (TD-563، B03-21): صورت سود و زیان و ترازنامه قرارداد مشترک سرور و مرورگر دارند
export type {
  StatementRow as IncomeStatementRow,
  StatementRow as BalanceSheetRow,
  IncomeStatementReport,
  BalanceSheetReport,
} from '../lib/accounting/financialStatements';

// v9.0.118 (TD-574، B03-32): کارت حساب قرارداد مشترک سرور و مرورگر دارد
export type { AccountCardRow as AccountLedgerRow, AccountCardReport as AccountLedgerReport } from '../lib/accounting/accountCard';

/** v8.0.16 (TD-260): ردیف ارزی که در نمای «همه ارزها» به ریال تبدیل شده است — ارز، مبلغ و نرخ اصلی آن */
export interface ForeignAmountOrigin {
  originalCurrency?: string;
  originalDebit?: number;
  originalCredit?: number;
  exchangeRate?: number;
}

export interface DetailedPartyLedgerItem extends ForeignAmountOrigin {
  rowNumber: number;
  voucherId: number;
  voucherNumber: number;
  manualVoucherNumber?: string;
  date: string;
  description: string;
  accountCode: string;
  accountName: string;
  detailedName?: string;
  detailedType?: string;
  currency: string;
  debit: number;
  credit: number;
  runningBalance: number;
  balanceType: 'بدهکار' | 'بستانکار' | 'بی‌حساب';
  isOpening?: boolean;
}

export interface DetailedPartyLedgerResult {
  party: {
    id?: number;
    name: string;
    partyType: string;
    phone?: string;
    code?: string;
    city?: string;
  } | null;
  openingBalance: number;
  openingBalanceType: 'بدهکار' | 'بستانکار' | 'بی‌حساب';
  totalDebit: number;
  totalCredit: number;
  finalBalance: number;
  finalBalanceType: 'بدهکار' | 'بستانکار' | 'بی‌حساب';
  netStatusText: string;
  /** ارز مبالغ گزارش: IRR در نمای همه ارزها، وگرنه همان ارز انتخاب‌شده */
  currency?: string;
  /** v9.0.229 (TD-572): بازه همین گزارش (ISO؛ null = از آغاز / تا امروز)، برای سرآیند چاپ */
  startDate?: string | null;
  endDate?: string | null;
  items: DetailedPartyLedgerItem[];
  /** v10.0.257 (TD-915 / TD-924، ت۵ الف): ردیف‌های حساب موقت طرف حساب؛ در مانده و جمع گردش بالا نیستند */
  temporaryRows?: import('../lib/accounting/partyTemporaryRows').PartyTemporaryRows;
  /** v11 phase 6.1t (U1): the party's draft vouchers apart, labelled (absent when the statement already counts them) */
  draftRows?: import('../lib/accounting/partyDraftRows').PartyDraftRows;
}

export interface FinancialSummaryStats {
  /** v10.0.251 (TD-967): the rial treasury accounts only */
  totalCashAndBank: number;
  /** v10.0.251 (TD-967): every treasury balance summed in its own currency, rials first */
  cashAndBankByCurrency?: Array<{ currency: string; amount: number }>;
  /** v12: the one definition of the main dashboard and the aging report (`openBalance.ts`); null while the account is not mapped */
  receivables: OpenBalance | null;
  payables: OpenBalance | null;
  totalChequesInCollection: number;
  totalChequesReceived: number;
  totalChequesPaid: number;
  totalRevenues: number;
  totalCostOfSales: number;
  totalExpenses: number;
  netProfit: number;
  /** every voucher, the drafts too; the income and the profit above count no draft */
  totalVouchersCount: number;
  /** v12: the drafts the income and the profit leave out */
  drafts?: UncountedDrafts;
}

/** the part of the summary the accounting service reads; the route adds the open balances and the drafts */
export type FinancialLedgerStats = Omit<FinancialSummaryStats, 'receivables' | 'payables' | 'drafts'>;

// v12: the ratios have one contract shared by the server and the screen
export type { FinancialRatiosReport } from '../lib/accounting/financialRatios';

export interface FiscalClosingAccountRow {
  accountId: number;
  accountCode: string;
  accountName: string;
  accountTitle?: string;
  accountType: string;
  balance: number;
  action: 'debit' | 'credit';
  amount: number;
}

export interface FiscalYearClosingPreview {
  year: number | string;
  closingDate: string;
  openingDateNewYear: string;
  totalRevenues: number;
  totalRevenue?: number;
  totalCostOfSales: number;
  totalExpenses: number;
  totalTemporaryDebit: number;
  totalTemporaryCredit: number;
  netProfit: number;
  isProfit: boolean;
  temporaryAccounts: FiscalClosingAccountRow[];
  permanentAccounts: FiscalClosingAccountRow[];
  summary?: {
    totalRevenue: number;
    totalExpenses: number;
    totalCostOfSales: number;
    netProfit: number;
    isProfit: boolean;
    temporaryCount: number;
    permanentCount: number;
  };
  summaryVouchersPreview: {
    title: string;
    voucherType: VoucherType;
    date: string;
    description: string;
    itemsCount: number;
    totalAmount: number;
  }[];
  /**
   * v8.0.2 (TD-252، تصمیم مالک محصول): اسناد حسابداری پیش‌نویسِ همین سال مالی. تا وقتی هستند بستن سال رد می‌شود؛
   * باید تأیید یا حذف شوند (فهرست حداکثر FISCAL_CLOSING_DRAFT_LIST_LIMIT سند، تعداد کل در draftVoucherCount).
   */
  draftVouchers?: FiscalClosingDraftVoucher[];
  draftVoucherCount?: number;
  /** v9.0.161 (TD-543): امروز از آخرین روز سال گذشته است؛ سال تمام‌نشده بسته نمی‌شود */
  yearEnded?: boolean;
  /** v9.0.162 (TD-544): سال‌های پیشینِ دارای سند که هنوز بازند؛ تا بسته نشوند این سال بسته نمی‌شود */
  earlierOpenYears?: number[];
}

/** v9.0.161 (TD-543): یک سال تمام‌شده در فرم بستن سال */
export interface FiscalClosingYearRow {
  year: number;
  status: 'open' | 'closed';
  hasVouchers: boolean;
  /** زمان سرور با Z */
  closedAt: string | null;
  closedBy: string | null;
}

/** v9.0.161 (TD-543): پاسخ `GET /accounting/fiscal-closing/years` */
export interface FiscalClosingYearsInfo {
  /** سال مالی امروز (باز؛ تا پایانش بسته نمی‌شود) */
  currentYear: number;
  /** سال‌های تمام‌شده، از قدیمی‌ترین سال دارای سند یا ثبت‌شده در fiscal_periods تا سال پیش از سال جاری */
  years: FiscalClosingYearRow[];
  /** سالی که فرم بستن سال با آن باز می‌شود: قدیمی‌ترین سال باز دارای سند؛ null یعنی سالی برای بستن نمانده است */
  defaultYear: number | null;
  /** آخرین سال بسته (سال‌های پس از آن همه بازند)؛ فقط همین سال بازگشایی می‌شود */
  reopenableYear: number | null;
}

/** v9.0.161 (TD-543): پاسخ `POST /accounting/fiscal-closing/reopen` */
export interface FiscalYearReopenResult {
  success: true;
  year: number;
  message: string;
  voidedVouchers: Array<{ id: number; voucherNumber: number; referenceNumber: string; action: 'deleted' | 'reversed'; reversalVoucherId: number | null }>;
}

export interface FiscalClosingDraftVoucher {
  id: number;
  voucherNumber: number;
  date: string;
  totalDebit: number;
  description: string;
  sourceDocumentId: number | null;
}

export interface FiscalYearClosingResult {
  success: boolean;
  message: string;
  year: number | string;
  netProfit: number;
  closingVouchers: JournalVoucher[];
}

export type HealthCheckStatus = 'healthy' | 'warning' | 'error';

export interface HealthCheckIssueItem {
  id: number | string;
  code?: string;
  title: string;
  subtitle?: string;
  amount?: number;
  /** v12: the currency of `amount`; rial when missing */
  currency?: string;
  date?: string;
  discrepancy?: number;
  details?: string;
  linkType?: 'voucher' | 'document' | 'cheque' | 'account' | 'bank_account' | 'item';
  linkId?: number | string;
}

export interface HealthCheckTestResult {
  id: string;
  category: 'vouchers' | 'accounts' | 'inventory' | 'documents' | 'treasury' | 'system';
  title: string;
  description: string;
  status: HealthCheckStatus;
  scoreImpact: number;
  count: number;
  message: string;
  quickFixHint?: string;
  quickFixAction?: 'sync_vouchers' | 'recalculate_banks' | 'open_vouchers' | 'open_treasury' | 'open_documents';
  items?: HealthCheckIssueItem[];
  metrics?: Record<string, number | string | boolean>;
}

export interface FinancialHealthReport {
  overallScore: number;
  healthGrade: string;
  healthStatus: HealthCheckStatus;
  scannedAt: string;
  scannedAtJalali: string;
  scanDurationMs: number;
  scannedStats: {
    totalVouchers: number;
    /** v12: how many of them wait for approval, so are in no report yet */
    draftVouchers: number;
    totalVoucherItems: number;
    totalAccounts: number;
    totalDocuments: number;
    totalCheques: number;
    totalItems: number;
  };
  summary: {
    healthyTestsCount: number;
    warningTestsCount: number;
    errorTestsCount: number;
    totalIssuesCount: number;
  };
  tests: HealthCheckTestResult[];
}
