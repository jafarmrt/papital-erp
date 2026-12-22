import {
  ChartOfAccountsService,
  VoucherService,
  TreasuryService,
  AccountingReportService,
  VoucherSyncService,
  FiscalYearService,
  AccountMappingService,
  FinancialHealthService
} from './accounting/index.js';
import { readUncountedDrafts } from './accounting/uncountedDrafts.js';

export {
  ChartOfAccountsService,
  VoucherService,
  TreasuryService,
  AccountingReportService,
  VoucherSyncService,
  FiscalYearService,
  AccountMappingService,
  FinancialHealthService
};

/**
 * AccountingService Facade
 * Provides a unified backwards-compatible entry point for all modular accounting subservices.
 */
export class AccountingService {
  // ================= Chart of Accounts =================
  static seedStandardAccounts = ChartOfAccountsService.seedStandardAccounts.bind(ChartOfAccountsService);
  static getAllAccounts = ChartOfAccountsService.getAllAccounts.bind(ChartOfAccountsService);
  static getAccountsTree = ChartOfAccountsService.getAccountsTree.bind(ChartOfAccountsService);
  static createAccount = ChartOfAccountsService.createAccount.bind(ChartOfAccountsService);
  static updateAccount = ChartOfAccountsService.updateAccount.bind(ChartOfAccountsService);
  static deleteAccount = ChartOfAccountsService.deleteAccount.bind(ChartOfAccountsService);
  static restoreAccount = ChartOfAccountsService.restoreAccount.bind(ChartOfAccountsService);

  // ================= Account Mappings & Concepts =================
  static getAccountMappings = AccountMappingService.getMappings.bind(AccountMappingService);
  static saveAccountMappings = AccountMappingService.saveMappings.bind(AccountMappingService);
  static resolveConceptualAccount = AccountMappingService.resolveAccount.bind(AccountMappingService);

  // ================= Journal Vouchers =================
  static getNextVoucherNumber = VoucherService.getNextVoucherNumber.bind(VoucherService);
  static getJournalVouchers = VoucherService.getJournalVouchers.bind(VoucherService);
  static getJournalVoucherById = VoucherService.getJournalVoucherById.bind(VoucherService);
  static createJournalVoucher = VoucherService.createJournalVoucher.bind(VoucherService);
  static updateJournalVoucher = VoucherService.updateJournalVoucher.bind(VoucherService);
  static deleteJournalVoucher = VoucherService.deleteJournalVoucher.bind(VoucherService);
  static reverseVoucher = VoucherService.reverseVoucher.bind(VoucherService);
  static correctVoucher = VoucherService.correctVoucher.bind(VoucherService);
  static finalizeJournalVoucher = VoucherService.finalizeJournalVoucher.bind(VoucherService);
  static finalizeJournalVouchers = VoucherService.finalizeJournalVouchers.bind(VoucherService);
  static approveJournalVouchers = VoucherService.approveJournalVouchers.bind(VoucherService);
  static setVoucherStatus = VoucherService.setVoucherStatus.bind(VoucherService);
  static checkFiscalPeriodOpen = VoucherService.checkFiscalPeriodOpen.bind(VoucherService);
  static isPeriodClosed = VoucherService.isPeriodClosed.bind(VoucherService);

  // ================= Treasury & Bank Accounts =================
  static getBankAccounts = TreasuryService.getBankAccounts.bind(TreasuryService);
  static recalculateAndSyncBankBalances = TreasuryService.recalculateAndSyncBankBalances.bind(TreasuryService);
  static getBankReconciliationReport = TreasuryService.getBankReconciliationReport.bind(TreasuryService);
  static generateNextAccountCode = TreasuryService.generateNextAccountCode.bind(TreasuryService);
  static createBankAccount = TreasuryService.createBankAccount.bind(TreasuryService);
  static updateBankAccount = TreasuryService.updateBankAccount.bind(TreasuryService);
  static deleteBankAccount = TreasuryService.deleteBankAccount.bind(TreasuryService);
  static getTreasuryTransactions = TreasuryService.getTreasuryTransactions.bind(TreasuryService);
  static getTreasuryTransactionPage = TreasuryService.getTreasuryTransactionPage.bind(TreasuryService);
  static generateTransactionNumber = TreasuryService.generateTransactionNumber.bind(TreasuryService);
  static createTreasuryTransaction = TreasuryService.createTreasuryTransaction.bind(TreasuryService);
  static voidTreasuryTransaction = TreasuryService.voidTreasuryTransaction.bind(TreasuryService);
  static createTreasuryTransfer = TreasuryService.createTreasuryTransfer.bind(TreasuryService);
  static reconcileTransactions = TreasuryService.reconcileTransactions.bind(TreasuryService);
  static previewTreasuryVoucher = TreasuryService.previewTreasuryVoucher.bind(TreasuryService);

  // ================= Cheques Management =================
  static getCheques = TreasuryService.getCheques.bind(TreasuryService);
  static createCheque = TreasuryService.createCheque.bind(TreasuryService);
  static updateChequeStatus = TreasuryService.updateChequeStatus.bind(TreasuryService);
  static deleteCheque = TreasuryService.deleteCheque.bind(TreasuryService);

  // ================= Financial & Accounting Reports =================
  static readUncountedDrafts = readUncountedDrafts;
  static getTrialBalance = AccountingReportService.getTrialBalance.bind(AccountingReportService);
  static getDetailedAccountCard = AccountingReportService.getDetailedAccountCard.bind(AccountingReportService);
  static getDetailedPartyLedger = AccountingReportService.getDetailedPartyLedger.bind(AccountingReportService);
  static getPartiesList = AccountingReportService.getPartiesList.bind(AccountingReportService);
  static getJournalBook = AccountingReportService.getJournalBook.bind(AccountingReportService);
  static getFinancialRatios = AccountingReportService.getFinancialRatios.bind(AccountingReportService);
  static getCashFlowReport = AccountingReportService.getCashFlowReport.bind(AccountingReportService);
  static getChequeReconciliationReport = AccountingReportService.getChequeReconciliationReport.bind(AccountingReportService);
  static getProjectSummaryReport = AccountingReportService.getProjectSummaryReport.bind(AccountingReportService);
  static getProjectDetailReport = AccountingReportService.getProjectDetailReport.bind(AccountingReportService);
  static getIncomeStatement = AccountingReportService.getIncomeStatement.bind(AccountingReportService);
  static getBalanceSheet = AccountingReportService.getBalanceSheet.bind(AccountingReportService);
  static getMultiCurrencySummary = AccountingReportService.getMultiCurrencySummary.bind(AccountingReportService);
  static getFinancialOverviewStats = AccountingReportService.getFinancialOverviewStats.bind(AccountingReportService);

  // ================= Voucher Auto-Sync Engine =================
  static autoCreateVoucherForInvoice = VoucherSyncService.autoCreateVoucherForInvoice.bind(VoucherSyncService);
  static autoCreateVoucherForPayroll = VoucherSyncService.autoCreateVoucherForPayroll.bind(VoucherSyncService);
  static syncSalesInvoiceVoucher = VoucherSyncService.syncSalesInvoiceVoucher.bind(VoucherSyncService);
  static syncPurchaseInvoiceVoucher = VoucherSyncService.syncPurchaseInvoiceVoucher.bind(VoucherSyncService);
  static syncWarehouseDocumentVoucher = VoucherSyncService.syncWarehouseDocumentVoucher.bind(VoucherSyncService);
  static syncMissingDocumentVouchers = VoucherSyncService.syncMissingDocumentVouchers.bind(VoucherSyncService);

  // ================= Fiscal Year Closing =================
  static getFiscalYearClosingPreview = FiscalYearService.getFiscalYearClosingPreview.bind(FiscalYearService);
  static executeFiscalYearClosing = FiscalYearService.executeFiscalYearClosing.bind(FiscalYearService);

  // ================= Financial Health Inspector =================
  static runFinancialHealthCheck = FinancialHealthService.runHealthCheck.bind(FinancialHealthService);
}
