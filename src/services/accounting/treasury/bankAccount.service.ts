import { maybeStartEntityWorkflow, terminateEntityWorkflows } from '../../system/entityWorkflowPort.js';
import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { accounts, bankAccounts, cheques, treasuryTransactions, journalVouchers, journalVoucherItems } from '../../../db/schema.js';
import { eq, asc, and, or, ne, inArray, sql } from 'drizzle-orm';
import type { BankAccount } from '../../../types.js';
import type { BankSyncStatus } from '../../../lib/treasury/bankSyncStatus.js';
import { NotFoundError, BusinessLogicError, ValidationError } from '../../../errors/customErrors.js';
import { AccountMappingService } from '../accountMapping.service.js';
import { VoucherService } from '../voucher.service.js';
import { businessTodayIsoDate } from '../../../lib/businessClock.js';
import type { JournalVoucher } from '../../../types.js';
import { fin, type DecimalValue } from '../../../lib/financialDecimal.js';
import { money } from '../../../lib/money.js';
import { BANK_OPENING_DATE_LABEL, applyOpeningRate, assertNoPendingOpeningApproval, assertOpeningYearOpen, moveOpeningVoucherDate, voidBankOpeningVouchers } from './bankOpeningVoucher.js';
import { openingRateToStore, openingRows, requireOpeningRate } from './bankOpeningRate.js';
import { openingApprovedValues, referencesTreasuryAccount } from '../../../lib/treasury/openingHoldings.js';
import { resolveTreasuryWriteDate } from './treasuryDate.js';
import { requireBankLedgerAccount } from './bankLinks.js';
import { assertBankCurrencyChangeAllowed, assertBankLedgerChangeAllowed, assertBankTypeChangeKeepsPaidCheques, assertPettyCashCurrency, requireTreasuryCurrency } from './bankAccountCurrency.js';
import { bankTotalsByCurrency, type BankCurrencyTotals } from '../../../lib/treasury/bankTotals.js';
import { normalizeTreasuryCurrency } from '../../../lib/treasury/treasuryCurrency.js';
import { assignTreasuryAccountCode, peekNextTreasuryAccountCode, type TreasuryAccountType } from './bankAccountCode.js';
import { auditBankAccountChange, auditBankBalanceSync, type TreasuryAuditActor } from './treasuryAudit.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';

/** گزارش تطبیق مانده حساب‌های خزانه با دفاتر (sync-reconcile و reconciliation-report) */
export interface BankReconciliationReport {
  syncedCount: number;
  discrepantCount: number;
  /** v10.1.63 (OBS-PR-11): accounts whose difference is only draft vouchers waiting for approval */
  pendingApprovalCount: number;
  unlinkedCount: number;
  /** the rial accounts only; the other currencies are in `totalsByCurrency` */
  totalCashAndBankLedger: number;
  totalCashAndBankTreasury: number;
  totalDiscrepancy: number;
  totalsByCurrency: BankCurrencyTotals[];
  accounts: BankAccount[];
}

export class BankAccountService {
  /**
   * v7.0.67 (P2-6): مانده‌ها با Decimal محاسبه می‌شوند؛ خروجی API (getBankAccounts) عدد است.
   *
   * v8.0.74 (TD-340، تصمیم مالک محصول — گزینه الف «از تراکنش‌ها»): مانده جاری هر حساب، مانده خزانه است (مانده اول دوره +
   * تراکنش‌های خزانه + چک‌های وصول‌شده)؛ مانده دفتر کل فقط برای گزارش اختلاف است. پیش‌تر مانده جاری حساب سرفصل‌دار همان
   * مانده دفتر کل بود (بی اسناد پیش‌نویس)، و ردیف سرفصل مشترک چند بانک در مانده دفتری همه آن‌ها شمرده می‌شد.
   */
  private static async computeBankBalances(db: DbExecutor = orm) {
    const rawList = await db.select({
      id: bankAccounts.id,
      code: bankAccounts.code,
      title: bankAccounts.title,
      type: bankAccounts.type,
      bankName: bankAccounts.bankName,
      accountNumber: bankAccounts.accountNumber,
      shebaNumber: bankAccounts.shebaNumber,
      cardNumber: bankAccounts.cardNumber,
      branch: bankAccounts.branch,
      initialBalance: bankAccounts.initialBalance,
      currentBalance: bankAccounts.currentBalance,
      currency: bankAccounts.currency,
      accountId: bankAccounts.accountId,
      accountName: accounts.name,
      accountCode: accounts.code,
      isActive: bankAccounts.isActive,
      notes: bankAccounts.notes,
      openingDate: bankAccounts.openingDate,
      openingExchangeRate: bankAccounts.openingExchangeRate,
      createdAt: bankAccounts.createdAt,
    })
    .from(bankAccounts)
    .leftJoin(accounts, eq(accounts.id, bankAccounts.accountId))
    .where(eq(bankAccounts.isDeleted, 0))
    .orderBy(asc(bankAccounts.code));

    // v9.0.102 (TD-509، B04-13): مانده‌ها با SUM … GROUP BY در SQL جمع می‌شوند و فقط ردیف‌های سرفصل‌های بانکی یا تفصیلی
    // بانک خوانده می‌شوند. پیش‌تر همه ردیف‌های تأییدشده دفتر کل، همه تراکنش‌ها و همه چک‌های وصول‌شده در هر درخواست به
    // حافظه می‌آمدند و در JS با هر بانک سنجیده می‌شدند (۲۰۰٬۰۰۰ ردیف سند ← ۱٬۶۳۹ ms برای ۱۵ بانک).
    // v8.0.74 (TD-340): ردیفی که تفصیلی بانک دارد فقط مال همان بانک است، حتی اگر چند بانک یک سرفصل داشته باشند
    const taggedBank = sql<number | null>`CASE WHEN ${journalVoucherItems.detailedType} = 'bank_account' AND COALESCE(${journalVoucherItems.detailedId}, 0) <> 0 THEN ${journalVoucherItems.detailedId} END`;
    const bankLedgerIds = [...new Set(rawList.map(b => b.accountId).filter((id): id is number => Boolean(id)))];
    const ledgerSums = await db.select({
      accountId: journalVoucherItems.accountId,
      taggedBank,
      debit: sql<string>`COALESCE(SUM(${journalVoucherItems.debit}), 0)::text`,
      credit: sql<string>`COALESCE(SUM(${journalVoucherItems.credit}), 0)::text`,
    })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(
      eq(journalVouchers.isDeleted, 0),
      // v8.0.15 (TD-270): ردیف حذف نرم‌شده (ویرایش سند پیش‌نویس پیش از تأیید) در مانده دفتری شمرده نمی‌شود
      eq(journalVoucherItems.isDeleted, 0),
      or(eq(journalVouchers.status, 'approved'), eq(journalVouchers.status, 'permanent')),
      bankLedgerIds.length > 0
        ? or(sql`${taggedBank} IS NOT NULL`, inArray(journalVoucherItems.accountId, bankLedgerIds))
        : sql`${taggedBank} IS NOT NULL`,
    ))
    .groupBy(journalVoucherItems.accountId, taggedBank);

    // v10.1.63 (OBS-PR-11, decision t40 item 13): the same rows of draft vouchers, so a difference that only waits for
    // their approval is told apart from a real difference
    const draftLedgerSums = await db.select({
      accountId: journalVoucherItems.accountId,
      taggedBank,
      debit: sql<string>`COALESCE(SUM(${journalVoucherItems.debit}), 0)::text`,
      credit: sql<string>`COALESCE(SUM(${journalVoucherItems.credit}), 0)::text`,
    })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(
      eq(journalVouchers.isDeleted, 0),
      eq(journalVoucherItems.isDeleted, 0),
      eq(journalVouchers.status, 'draft'),
      bankLedgerIds.length > 0
        ? or(sql`${taggedBank} IS NOT NULL`, inArray(journalVoucherItems.accountId, bankLedgerIds))
        : sql`${taggedBank} IS NOT NULL`,
    ))
    .groupBy(journalVoucherItems.accountId, taggedBank);

    // v8.0.26 (TD-278): تراکنش‌های پیشین با روش «چک» (و معکوس ابطال آن‌ها) پول حساب را جابه‌جا نکرده‌اند — مانده حساب
    // تغییر نکرد و سندشان اسناد دریافتنی/پرداختنی را گرفت — پس در مانده خزانه حساب شمرده نمی‌شوند.
    const treasurySums = await db.select({
      bankAccountId: treasuryTransactions.bankAccountId,
      type: treasuryTransactions.type,
      amount: sql<string>`COALESCE(SUM(${treasuryTransactions.amount}), 0)::text`,
    })
    .from(treasuryTransactions)
    .where(and(eq(treasuryTransactions.isDeleted, 0), ne(treasuryTransactions.method, 'cheque')))
    .groupBy(treasuryTransactions.bankAccountId, treasuryTransactions.type);

    // v8.0.24 (TD-276): چک وصول‌شده (passed، وضعیت پایانی و غیرقابل حذف) هم پول حساب بانکی را جابه‌جا می‌کند: چک دریافتی
    // به حساب واریز و چک پرداختی از آن برداشت شده است (سند وصول همان حساب را بدهکار/بستانکار می‌کند). پیش‌تر مانده خزانه
    // فقط تراکنش‌های خزانه را می‌شمرد و حساب پس از هر وصول چک «مغایر» نشان داده می‌شد.
    const chequeSums = await db.select({
      bankAccountId: cheques.bankAccountId,
      type: cheques.type,
      amount: sql<string>`COALESCE(SUM(${cheques.amount}), 0)::text`,
    })
    .from(cheques)
    .where(and(eq(cheques.isDeleted, 0), eq(cheques.status, 'passed')))
    .groupBy(cheques.bankAccountId, cheques.type);

    // V2.0.0: حساب‌هایی که سند افتتاحیه دارند — مانده اولیه در دفتر ثبت شده و
    // نباید در محاسبه ledgerBalance دوباره اضافه شود (جلوگیری از دوبرابرشماری)
    const openingVoucherBanks = new Set<number>();
    const openingVouchers = await db.select({
      referenceId: journalVouchers.referenceId,
    })
    .from(journalVouchers)
    .where(and(
      eq(journalVouchers.referenceModule, 'treasury_opening'),
      referencesTreasuryAccount,
      eq(journalVouchers.isDeleted, 0),
      // v8.0.74 (TD-340): سند افتتاحیه پیش‌نویس در مانده دفتری نیامده است، پس مانده اول دوره هنوز باید افزوده شود
      or(eq(journalVouchers.status, 'approved'), eq(journalVouchers.status, 'permanent'))
    ));
    for (const ov of openingVouchers) {
      if (ov.referenceId) openingVoucherBanks.add(Number(ov.referenceId));
    }
    const draftOpeningBanks = new Set<number>();
    const draftOpenings = await db.select({ referenceId: journalVouchers.referenceId }).from(journalVouchers)
      .where(and(eq(journalVouchers.referenceModule, 'treasury_opening'), referencesTreasuryAccount, eq(journalVouchers.isDeleted, 0), eq(journalVouchers.status, 'draft')));
    for (const ov of draftOpenings) {
      if (ov.referenceId) draftOpeningBanks.add(Number(ov.referenceId));
    }
    // 10.3 package 4 (OBS-R1-65): accounts whose opening voucher is issued, in any status. v11 phase 3.1 (M2): the start date
    // is fixed only once that voucher (the first, as `openingVoucherOf`) is approved; a draft moves with it
    const issuedOpeningBanks = new Set<number>();
    const lockedOpeningDateBanks = new Set<number>();
    for (const ov of await db.select({ referenceId: journalVouchers.referenceId, status: journalVouchers.status }).from(journalVouchers)
      .where(and(eq(journalVouchers.referenceModule, 'treasury_opening'), referencesTreasuryAccount, eq(journalVouchers.voucherType, 'opening'), eq(journalVouchers.isDeleted, 0)))
      .orderBy(journalVouchers.id)) {
      const bankId = Number(ov.referenceId);
      if (issuedOpeningBanks.has(bankId)) continue;
      issuedOpeningBanks.add(bankId);
      if (ov.status !== 'draft') lockedOpeningDateBanks.add(bankId);
    }

    // v12: what the approved vouchers of a foreign account's opening balance hold, for the preview of a new rate
    const approvedValues = await openingApprovedValues(db, rawList);

    return rawList.map(b => {
      const initBal = fin(b.initialBalance);

      let totalDebit = fin(0);
      let totalCredit = fin(0);
      const belongs = (row: { accountId: number | null; taggedBank: number | null }) => {
        const tagged = row.taggedBank === null || row.taggedBank === undefined ? null : Number(row.taggedBank);
        return Boolean(b.accountId && row.accountId === b.accountId && tagged === null) || tagged === b.id;
      };
      for (const row of ledgerSums) {
        if (belongs(row)) {
          totalDebit = totalDebit.add(fin(row.debit));
          totalCredit = totalCredit.add(fin(row.credit));
        }
      }
      let draftNet = fin(0);
      for (const row of draftLedgerSums) {
        if (belongs(row)) draftNet = draftNet.add(fin(row.debit)).subtract(fin(row.credit));
      }

      let receipts = fin(0);
      let payments = fin(0);
      for (const tx of treasurySums) {
        if (tx.bankAccountId !== b.id) continue;
        if (tx.type === 'receipt') receipts = receipts.add(fin(tx.amount));
        else if (tx.type === 'payment') payments = payments.add(fin(tx.amount));
      }
      for (const chq of chequeSums) {
        if (chq.bankAccountId !== b.id) continue;
        if (chq.type === 'received') receipts = receipts.add(fin(chq.amount));
        else payments = payments.add(fin(chq.amount));
      }

      const treasuryBalance = initBal.add(receipts).subtract(payments);
      // V2.0.0: اگر سند افتتاحیه برای این حساب صادر شده، مانده اولیه داخل دفتر است
      // و دیگر به ledgerBalance اضافه نمی‌شود (حساب‌های قدیمیِ بدون سند با فرمول قدیمی)
      const hasOpeningVoucher = openingVoucherBanks.has(b.id);
      const ledgerBalance = (hasOpeningVoucher ? fin(0) : initBal).add(totalDebit).subtract(totalCredit);
      const discrepancy = ledgerBalance.subtract(treasuryBalance).abs();
      const hasLedgerRows = !totalDebit.isZero() || !totalCredit.isZero();

      // v10.1.63 (OBS-PR-11): with the draft vouchers counted too (a draft opening voucher holds the opening balance), the
      // ledger equals the treasury balance: the difference only waits for those drafts to be approved
      const hasAnyOpeningVoucher = hasOpeningVoucher || draftOpeningBanks.has(b.id);
      const ledgerWithDrafts = (hasAnyOpeningVoucher ? fin(0) : initBal).add(totalDebit).subtract(totalCredit).add(draftNet);
      const waitsForDrafts = ledgerWithDrafts.subtract(treasuryBalance).abs().lessThan(0.01);

      let syncStatus: BankSyncStatus = 'synced';
      const currentBalance = treasuryBalance;

      if (!b.accountId && !hasLedgerRows && draftNet.isZero()) {
        syncStatus = 'unlinked';
      } else if (discrepancy.lessThan(0.01)) {
        syncStatus = 'synced';
      } else {
        syncStatus = waitsForDrafts ? 'pending_approval' : 'discrepant';
      }

      return { row: b, initBal, currentBalance, ledgerBalance, treasuryBalance, totalDebit, totalCredit, discrepancy, syncStatus, openingVoucherIssued: issuedOpeningBanks.has(b.id), openingDateLocked: lockedOpeningDateBanks.has(b.id), openingApproved: approvedValues.get(b.id) ?? null };
    });
  }

  static async getBankAccounts(): Promise<BankAccount[]> {
    return (await this.computeBankBalances()).map(c => this.toBankAccountDto(c));
  }

  // قرارداد API: مبالغ در پاسخ عدد هستند (P2-6)
  private static toBankAccountDto(
    { row: b, initBal, currentBalance, ledgerBalance, treasuryBalance, totalDebit, totalCredit, discrepancy, syncStatus, openingVoucherIssued, openingDateLocked, openingApproved }: Awaited<ReturnType<typeof BankAccountService.computeBankBalances>>[number]
  ): BankAccount {
    return ({
      ...b,
      type: b.type as BankAccount['type'],
      openingDate: b.openingDate || '',
      openingVoucherIssued,
      openingDateLocked,
      openingExchangeRate: b.openingExchangeRate?.toNumber() ?? null,
      openingApproved: openingApproved ? { amount: openingApproved.amount.toNumber(), rial: openingApproved.rial.toNumber(), rates: openingApproved.rates.map(r => r.toNumber()), atStoredRate: openingApproved.atStoredRate } : null,
      initialBalance: initBal.toNumber(),
      currentBalance: currentBalance.toNumber(),
      ledgerBalance: ledgerBalance.toNumber(),
      treasuryBalance: treasuryBalance.toNumber(),
      totalDebit: totalDebit.toNumber(),
      totalCredit: totalCredit.toNumber(),
      discrepancy: discrepancy.toNumber(),
      syncStatus,
      bank_name: b.bankName || '',
      account_number: b.accountNumber || '',
      sheba_number: b.shebaNumber || '',
      card_number: b.cardNumber || '',
      initial_balance: initBal.toNumber(),
      current_balance: currentBalance.toNumber(),
      account_id: b.accountId,
      account_name: b.accountName || undefined,
      account_code: b.accountCode || undefined,
      is_active: b.isActive ?? 1,
    }) as BankAccount;
  }

  /**
   * گزارش تطبیق مانده حساب‌های خزانه با دفاتر (بدون ذخیره). v7.0.127 (TD-247): جمع کل‌ها با Decimal، نه `+=`
   * اعداد جاوااسکریپت (AGENTS.md §1.8)؛ خروجی API عدد است.
   */
  static async getBankReconciliationReport(): Promise<BankReconciliationReport> {
    return this.summarizeReconciliation(await this.computeBankBalances());
  }

  /**
   * v8.0.74 (TD-340، تصمیم مالک محصول — گزینه الف): «همگام‌سازی مانده بانک‌ها» مانده جاری هر حساب را زیر قفل همه بانک‌ها
   * (به ترتیب شناسه) از مانده اول دوره، تراکنش‌های خزانه و چک‌های وصول‌شده می‌سازد؛ اختلاف با دفتر کل فقط گزارش می‌شود.
   * پیش‌تر بیرون از تراکنش و بی‌قفل، مانده جاری با مانده دفتر کل (بی اسناد پیش‌نویس) بازنویسی می‌شد: پرداخت پیش‌نویس
   * ۳۰۰ مانده ۷۰۰ را ۱۰۰۰ می‌کرد و پرداخت هم‌زمان گم می‌شد.
   */
  static async recalculateAndSyncBankBalances(audit?: TreasuryAuditActor): Promise<BankReconciliationReport> {
    return await idempotentTransaction(async (tx) => {
      await tx.select({ id: bankAccounts.id }).from(bankAccounts)
        .where(eq(bankAccounts.isDeleted, 0))
        .orderBy(asc(bankAccounts.id))
        .for('update');
      const computed = await this.computeBankBalances(tx);
      for (const bank of computed) {
        if (fin(bank.row.currentBalance).equals(bank.treasuryBalance)) continue;
        await tx.update(bankAccounts).set({
          currentBalance: money(bank.treasuryBalance)
        }).where(eq(bankAccounts.id, bank.row.id));
      }
      const report = this.summarizeReconciliation(computed);
      // v10.0.262 (TD-934): ممیزی همگام‌سازی با `tx` همین همگام‌سازی
      await auditBankBalanceSync(tx, audit, report);
      return report;
    });
  }

  private static summarizeReconciliation(computed: Awaited<ReturnType<typeof BankAccountService.computeBankBalances>>): BankReconciliationReport {
    let syncedCount = 0;
    let discrepantCount = 0;
    let pendingApprovalCount = 0;
    let unlinkedCount = 0;

    for (const bank of computed) {
      if (bank.syncStatus === 'synced') syncedCount++;
      else if (bank.syncStatus === 'discrepant') discrepantCount++;
      else if (bank.syncStatus === 'pending_approval') pendingApprovalCount++;
      else unlinkedCount++;
    }

    const banks = computed.map(c => this.toBankAccountDto(c));
    // v12: the three totals are of the rial accounts; every currency has its own in `totalsByCurrency`
    const totalsByCurrency = bankTotalsByCurrency(computed.map(c => ({ ...c, currency: c.row.currency })));
    const rial = totalsByCurrency.find(t => t.currency === 'IRR');
    return {
      syncedCount,
      discrepantCount,
      pendingApprovalCount,
      unlinkedCount,
      totalCashAndBankLedger: rial?.ledger ?? 0,
      totalCashAndBankTreasury: rial?.treasury ?? 0,
      totalDiscrepancy: rial?.discrepancy ?? 0,
      totalsByCurrency,
      accounts: banks.map(b => ({
        id: b.id,
        code: b.code,
        title: b.title,
        type: b.type,
        currency: String(normalizeTreasuryCurrency(b.currency) ?? 'IRR'),
        accountCode: b.accountCode,
        accountName: b.accountName,
        initialBalance: b.initialBalance || 0,
        ledgerBalance: b.ledgerBalance || 0,
        treasuryBalance: b.treasuryBalance || 0,
        currentBalance: b.currentBalance || 0,
        totalDebit: b.totalDebit || 0,
        totalCredit: b.totalCredit || 0,
        discrepancy: b.discrepancy || 0,
        syncStatus: b.syncStatus || 'synced',
        notes: b.notes,
      }))
    };
  }

  /**
   * V4.0.37: پیش‌نمایش کد خودکار حساب خزانه بر اساس نوع (BANK-01, CASH-01, POS-01) برای فرم.
   * v8.0.78 (TD-325): کد نهایی هنگام ثبت از شمارنده اتمی گرفته می‌شود (`assignTreasuryAccountCode`).
   */
  static async generateNextAccountCode(type: 'bank' | 'cash' | 'pos' | 'petty_cash'): Promise<string> {
    return peekNextTreasuryAccountCode(type);
  }

  static async createBankAccount(data: {
    code?: string;
    title: string;
    type: 'bank' | 'cash' | 'pos' | 'petty_cash';
    bankName?: string;
    accountNumber?: string;
    shebaNumber?: string;
    cardNumber?: string;
    branch?: string;
    initialBalance?: number;
    currency?: string;
    accountId?: number | null;
    notes?: string;
    /** 10.3 package 4 (OBS-R1-65, decision ت۴۷ item 2): «تاریخ آغاز حساب»; empty is the business today, a later day 422 */
    openingDate?: string;
    /** v12: «نرخ روز آغاز», rials per unit of a foreign account; required with a foreign opening balance, dropped in rials */
    openingExchangeRate?: DecimalValue | null;
    userId?: number;
    username?: string;
    strict?: boolean;
    /** v10.0.262 (TD-934): ممیزی تعریف حساب با `tx` همین تعریف */
    audit?: TreasuryAuditActor;
  }, externalTx?: DbExecutor): Promise<BankAccount> {
    const initialBal = money(data.initialBalance);
    const isStrict = data.strict !== false;
    const openingDate = await resolveTreasuryWriteDate(data.openingDate, BANK_OPENING_DATE_LABEL);
    // v9.0.99 (TD-508، ت۵ الف): ارز از فهرست پشتیبانی‌شده (خالی ← ریال)
    const currency = requireTreasuryCurrency(data.currency);
    // v10.1.32 (D-16): تنخواه‌گردان فقط ریالی است
    assertPettyCashCurrency(data.type, currency);

    // V4.0.5 (F-3 / TD-093): قانون صریح — اگر موجودی اولیه غیرصفر باشد، انتساب به سرفصل معین حسابداری برای صدور سند افتتاحیه الزامی است
    if (!initialBal.isZero() && !data.accountId && isStrict) {
      throw new ValidationError('برای ثبت حساب بانکی یا صندوق با موجودی اولیه غیرصفر، انتخاب سرفصل معین حسابداری الزامی است.');
    }

    const openingExchangeRate = openingRateToStore(currency, data.openingExchangeRate);
    // v12: also when a workflow issues the voucher later, so the approval never waits for a rate
    if (!initialBal.isZero()) requireOpeningRate({ title: data.title.trim(), currency, openingExchangeRate });

    const run = async (tx: DbExecutor) => {
      // v8.0.78 (TD-325): کد از شمارنده اتمی پیشوند، یا کد دستی یکتا زیر قفل همان شمارنده
      const finalCode = await assignTreasuryAccountCode(tx, data.type, data.code);

      // v9.0.100 (TD-510): سرفصل معین فعال زیر کل ۱۰
      const ledgerAccountId = await requireBankLedgerAccount(tx, data.accountId);
      const [inserted] = await tx.insert(bankAccounts).values({
        code: finalCode,
        title: data.title.trim(),
        type: data.type,
        bankName: data.bankName?.trim() || '',
        accountNumber: data.accountNumber?.trim() || '',
        shebaNumber: data.shebaNumber?.trim() || '',
        cardNumber: data.cardNumber?.trim() || '',
        branch: data.branch?.trim() || '',
        initialBalance: initialBal,
        currentBalance: initialBal,
        currency,
        accountId: ledgerAccountId,
        isActive: 1,
        notes: data.notes?.trim() || '',
        openingDate,
        openingExchangeRate: openingExchangeRate ? money(openingExchangeRate) : null,
      }).returning();

      // V2.0.0: سند افتتاحیه موجودی اولیه — DR معین بانک / CR سرمایه اولیه (4001)
      // ورکفلو شرطی: اگر تعریف workflow فعال برای «bank_account» باشد، سند پس از تأیید نهایی صادر می‌شود
      if (!initialBal.isZero()) {
        // v10.0.250 (OBS-R2-02): through the workflow port of the composition root, no dynamic import of the engine
        const wfInstance = await maybeStartEntityWorkflow({
          entityType: 'bank_account',
          entityId: String(inserted.id),
          userId: data.userId,
          userName: data.username,
          tx // v8.0.77 (TD-324)
        });
        if (!wfInstance) {
          await this.issueTreasuryOpeningVoucher(inserted.id, {
            userId: data.userId,
            username: data.username,
            tx,
            strict: isStrict
          });
        } else if (ledgerAccountId) {
          // 10.3 package 4 (OBS-R1-65): the voucher waits for the final approval and carries the start date, so a start
          // date in a closed fiscal year is refused now as well as at the approval
          await assertOpeningYearOpen(tx, inserted, openingDate);
        }
      }

      const created = {
        ...inserted,
        type: inserted.type as BankAccount['type'],
      } as BankAccount;
      await auditBankAccountChange(tx, data.audit, 'CREATE', created.id, created.title, null, { ...created });
      return created;
    };

    if (externalTx) {
      return run(externalTx);
    }
    return idempotentTransaction(run);
  }

  /**
   * V2.0.0: سند افتتاحیه موجودی اولیه حساب خزانه — اتمیک و idempotent
   * DR معین بانک (linked account) / CR سرمایه اولیه (4001)
   */
  static async issueTreasuryOpeningVoucher(bankId: number, params: {
    userId?: number;
    username?: string;
    tx: DbExecutor;
    strict?: boolean;
  }): Promise<JournalVoucher | null> {
    const executor = params.tx;
    const isStrict = params.strict !== false;
    // 10.3 package 4 (OBS-R1-65): FOR UPDATE, so an approval and an edit of the start date take turns: the edit waits and
    // then finds the voucher (422), or the approval waits and dates the voucher with the edited day (create and edit hold
    // this row already)
    const [bank] = await executor.select().from(bankAccounts).where(eq(bankAccounts.id, bankId)).for('update');
    if (!bank || bank.isDeleted === 1) {
      if (isStrict) throw new NotFoundError(`حساب بانکی یا صندوق با شناسه ${bankId} یافت نشد.`);
      return null;
    }

    const initialBal = fin(bank.initialBalance);
    if (initialBal.isZero()) return null; // بدون مانده — سند نیاز ندارد
    if (!bank.accountId) {
      if (isStrict) {
        throw new ValidationError(`حساب «${bank.title}» دارای موجودی اولیه است اما به سرفصل معین حسابداری متصل نشده است.`);
      }
      return null;
    }

    // idempotency: سند افتتاحیه قبلی؟
    const [existing] = await executor.select({ id: journalVouchers.id })
      .from(journalVouchers)
      .where(and(
        eq(journalVouchers.referenceModule, 'treasury_opening'),
        eq(journalVouchers.referenceId, bankId),
        referencesTreasuryAccount,
        eq(journalVouchers.isDeleted, 0)
      ));
    if (existing) return VoucherService.getJournalVoucherById(existing.id, params.tx);

    const capitalAcc = await AccountMappingService.getOpeningCapitalAccount(params.tx);
    if (!capitalAcc) {
      throw new ValidationError('حساب «سرمایه اولیه» (4001) برای صدور سند افتتاحیه یافت نشد — از تنظیمات ← تنظیمات حسابداری پیکربندی کنید.');
    }

    // v12: an account that waited for its approval since before the rate field gets it in the edit form, then the approval
    const rate = requireOpeningRate(bank);
    // 10.3 package 4 (OBS-R1-65, decision ت۴۷ item 2): the account's start date; an account defined before it has none
    // and its first opening voucher is dated the business today, as before
    const openingDate = bank.openingDate || await businessTodayIsoDate();
    await assertOpeningYearOpen(executor, bank, openingDate);

    const created = await VoucherService.createJournalVoucher({
      date: openingDate,
      voucherType: 'opening',
      status: 'draft',
      description: `سند افتتاحیه موجودی اولیه ${bank.title} (${bank.type === 'bank' ? 'حساب بانکی' : 'صندوق'})`,
      referenceModule: 'treasury_opening',
      referenceId: bankId,
      referenceNumber: bank.code,
      currency: bank.currency || 'IRR',
      userId: params.userId,
      username: params.username,
      items: openingRows({
        bank: { ...bank, accountId: bank.accountId }, capitalAccountId: capitalAcc.id, amount: initialBal, rate,
        bankDescription: `موجودی اولیه ${bank.title}`,
        capitalDescription: `ثبت موجودی اولیه ${bank.title} در سرمایه`,
      }),
    }, params.tx);

    if (!created && isStrict) {
      throw new ValidationError(`صدور سند افتتاحیه برای حساب «${bank.title}» ناموفق بود.`);
    }

    return created;
  }

  static async updateBankAccount(id: number, data: Partial<{
    title: string;
    code: string;
    type: 'bank' | 'cash' | 'pos' | 'petty_cash';
    bankName: string;
    accountNumber: string;
    shebaNumber: string;
    cardNumber: string;
    branch: string;
    initialBalance: number;
    currency: string;
    accountId: number | null;
    isActive: number;
    notes: string;
    /** 10.3 package 4 (OBS-R1-65): a new «تاریخ آغاز حساب»; empty or absent keeps the stored one */
    openingDate: string;
    /** v12: a new «نرخ روز آغاز» of a foreign account; absent keeps the stored one */
    openingExchangeRate: DecimalValue | null;
    userId?: number;
    username?: string;
    strict?: boolean;
    /** v10.0.262 (TD-934): ممیزی ویرایش با قبل (زیر قفل ردیف) و بعد، با `tx` همین ویرایش */
    audit?: TreasuryAuditActor;
  }>, externalTx?: DbExecutor): Promise<BankAccount> {
    const isStrict = data.strict !== false;
    const requestedOpeningDate = data.openingDate?.trim()
      ? await resolveTreasuryWriteDate(data.openingDate, BANK_OPENING_DATE_LABEL)
      : undefined;

    const run = async (tx: DbExecutor) => {
      // v8.0.78 (TD-325): ردیف بانک FOR UPDATE قفل و تفاوت مانده اول دوره زیر همین قفل حساب می‌شود (پیش‌تر دو ویرایش
      // هم‌زمان ۱۰۰ ← ۱۵۰ هر دو تفاوت ۵۰ را از مقدار کهنه می‌گرفتند و موجودی جاری ۲۰۰ می‌شد)؛ حساب حذف‌شده ویرایش نمی‌شود
      const [existing] = await tx.select().from(bankAccounts)
        .where(and(eq(bankAccounts.id, id), eq(bankAccounts.isDeleted, 0)))
        .for('update');
      if (!existing) throw new NotFoundError('حساب بانکی یا صندوق یافت نشد');
      // v9.0.71 (TD-504، ت۸): تغییر مانده اول دوره در انتظار تأیید گردش‌کار رد می‌شود
      if (data.initialBalance !== undefined && !fin(data.initialBalance).round(4).equals(fin(existing.initialBalance))) {
        await assertNoPendingOpeningApproval(tx, existing);
      }
      // 10.3 package 4 (OBS-R1-65): the start date changes until the opening voucher is approved; v11 phase 3.1 (M2): a
      // draft opening voucher takes the new date with it
      const openingDateChanges = requestedOpeningDate !== undefined && requestedOpeningDate !== (existing.openingDate || '');
      if (openingDateChanges) await moveOpeningVoucherDate(tx, existing, requestedOpeningDate);
      // v9.0.99 (TD-508، ت۵ الف): ارز ویرایش می‌شود تا نخستین گردش حساب؛ پس از آن 422 (پیش‌تر بی‌صدا نادیده گرفته می‌شد)
      const newCurrency = data.currency !== undefined ? requireTreasuryCurrency(data.currency) : undefined;
      if (newCurrency) await assertBankCurrencyChangeAllowed(tx, existing, newCurrency);
      // v10.1.32 (D-16): تنخواه‌گردان فقط ریالی است، فقط وقتی نوع یا ارز عوض می‌شود سنجیده می‌شود تا حساب قدیمی
      // غیرریالی از نوع تنخواه (که ارزش پس از نخستین گردش ثابت است) همچنان ویرایش شود
      const typeChanges = Boolean(data.type) && data.type !== existing.type;
      const currencyChanges = Boolean(newCurrency) && newCurrency !== normalizeTreasuryCurrency(existing.currency ?? '');
      if (typeChanges || currencyChanges) assertPettyCashCurrency(data.type || existing.type, newCurrency || existing.currency);
      if (typeChanges && data.type) await assertBankTypeChangeKeepsPaidCheques(tx, existing, data.type);
      // v9.0.100 (TD-510): سرفصل تازه معین فعال زیر کل ۱۰ باشد (سرفصل بی‌تغییر حساب‌های قدیمی دوباره سنجیده نمی‌شود)
      // v10.0.254 (TD-969): سرفصل معین پس از نخستین گردش ثابت است (422 `BANK_ACCOUNT_LEDGER_LOCKED`)
      const ledgerChanges = data.accountId !== undefined && (data.accountId || null) !== (existing.accountId || null);
      if (ledgerChanges) await assertBankLedgerChangeAllowed(tx, existing, data.accountId || null);
      const ledgerAccountId = ledgerChanges ? await requireBankLedgerAccount(tx, data.accountId) : undefined;
      // v12: the opening rate; a new currency drops the rate of the old one, and a foreign balance is never without one
      const nextCurrency = newCurrency || existing.currency;
      const nextRate = data.openingExchangeRate !== undefined
        ? openingRateToStore(nextCurrency, data.openingExchangeRate)
        : currencyChanges ? null : openingRateToStore(nextCurrency, existing.openingExchangeRate);
      const storedRate = existing.openingExchangeRate ?? null;
      const rateChanges = nextRate === null || storedRate === null ? nextRate !== storedRate : !nextRate.equals(storedRate);
      const nextInitial = data.initialBalance === undefined ? fin(existing.initialBalance) : fin(data.initialBalance).round(4);
      const balanceChanges = !nextInitial.equals(fin(existing.initialBalance));
      if (balanceChanges || (rateChanges && !nextInitial.isZero())) {
        requireOpeningRate({ title: existing.title, currency: nextCurrency, openingExchangeRate: nextRate });
      }
      const newCode = data.code?.trim();
      if (newCode && newCode.toLowerCase() !== String(existing.code || '').trim().toLowerCase()) {
        await assignTreasuryAccountCode(tx, (data.type || existing.type) as TreasuryAccountType, newCode, id);
      }

      const fields = {
        ...(data.title ? { title: data.title.trim() } : {}),
        ...(newCode ? { code: newCode } : {}),
        ...(data.type ? { type: data.type } : {}),
        ...(data.bankName !== undefined ? { bankName: data.bankName.trim() } : {}),
        ...(data.accountNumber !== undefined ? { accountNumber: data.accountNumber.trim() } : {}),
        ...(data.shebaNumber !== undefined ? { shebaNumber: data.shebaNumber.trim() } : {}),
        ...(data.cardNumber !== undefined ? { cardNumber: data.cardNumber.trim() } : {}),
        ...(data.branch !== undefined ? { branch: data.branch.trim() } : {}),
        ...(newCurrency && newCurrency !== (existing.currency || 'IRR').toUpperCase() ? { currency: newCurrency } : {}),
        ...(ledgerAccountId !== undefined ? { accountId: ledgerAccountId } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        ...(data.notes !== undefined ? { notes: data.notes.trim() } : {}),
        ...(openingDateChanges ? { openingDate: requestedOpeningDate } : {}),
        ...(rateChanges ? { openingExchangeRate: nextRate ? money(nextRate) : null } : {}),
      };
      // فقط مانده اول دوره: ردیف بی‌تغییر فیلد دیگر (update خالی در drizzle خطاست)
      const [updated] = Object.keys(fields).length > 0
        ? await tx.update(bankAccounts).set(fields).where(eq(bankAccounts.id, id)).returning()
        : [existing];

      // v12: the vouchers of the balance held so far take the new rate before a change of the balance is posted at it
      if (nextRate && (rateChanges || data.openingExchangeRate !== undefined)) {
        await applyOpeningRate(tx, updated, nextRate, async () => {
          const capital = await AccountMappingService.getOpeningCapitalAccount(tx);
          if (!capital) throw new ValidationError('حساب «سرمایه اولیه» (4001) برای اصلاح نرخ سند افتتاحیه یافت نشد؛ از تنظیمات حسابداری پیکربندی کنید.');
          return capital.id;
        }, { userId: data.userId, username: data.username });
      }

      // V2.0.0: تغییر موجودی اولیه → سند اصلاحی مابه‌التفاوت (فقط برای حساب‌های کدینگ‌شده)
      if (data.initialBalance !== undefined) {
        const newInitial = fin(data.initialBalance).round(4);
        const oldInitial = fin(existing.initialBalance);
        const delta = newInitial.subtract(oldInitial).round(4);
        // اصلاح currentBalance با دلتا
        if (!delta.isZero()) {
          const newCur = fin(updated.currentBalance).add(delta).round(4);
          await tx.update(bankAccounts).set({ currentBalance: money(newCur), initialBalance: money(newInitial) }).where(eq(bankAccounts.id, id));
        }
        if (!delta.isZero()) {
          if (!updated.accountId && isStrict) {
            throw new ValidationError('برای به‌روزرسانی موجودی اولیه حساب خزانه، اتصال به سرفصل معین حسابداری الزامی است.');
          }

          if (updated.accountId) {
            const [openingVoucher] = await tx.select({ id: journalVouchers.id })
              .from(journalVouchers)
              .where(and(
                eq(journalVouchers.referenceModule, 'treasury_opening'),
                eq(journalVouchers.referenceId, id),
                referencesTreasuryAccount,
                eq(journalVouchers.isDeleted, 0)
              ));
            if (openingVoucher) {
              // سند افتتاحیه قبلی موجود است → سند اصلاحی مابه‌التفاوت
              const capitalAcc = await AccountMappingService.getOpeningCapitalAccount(tx);
              if (!capitalAcc) {
                throw new ValidationError('حساب «سرمایه اولیه» (4001) برای اصلاح سند افتتاحیه یافت نشد — از تنظیمات حسابداری پیکربندی کنید.');
              }
              const isIncrease = delta.isPositive();
              const adjVoucher = await VoucherService.createJournalVoucher({
                date: await businessTodayIsoDate(),
                voucherType: 'adjustment',
                status: 'draft',
                description: `اصلاح موجودی اولیه ${updated.title} (${isIncrease ? '+' : ''}${delta.toString()})`,
                referenceModule: 'treasury_opening',
                referenceId: id,
                referenceNumber: updated.code,
                currency: updated.currency || 'IRR',
                userId: data.userId,
                username: data.username,
                items: openingRows({
                  bank: { ...updated, accountId: updated.accountId }, capitalAccountId: capitalAcc.id, amount: delta, rate: requireOpeningRate(updated),
                  bankDescription: `اصلاح موجودی اولیه ${updated.title}`,
                  capitalDescription: `اصلاح سهم سرمایه بابت موجودی اولیه ${updated.title}`,
                }),
              }, tx);

              if (!adjVoucher && isStrict) {
                throw new ValidationError(`ثبت سند اصلاحی موجودی اولیه برای حساب «${updated.title}» ناموفق بود.`);
              }
            } else if (!newInitial.isZero()) {
              // حساب قدیمی بدون سند افتتاحیه → اکنون سند افتتاحیه صادر کن
              await this.issueTreasuryOpeningVoucher(id, {
                userId: data.userId,
                username: data.username,
                tx,
                strict: isStrict
              });
            }
          }
        }
      }

      const after = {
        ...updated,
        type: updated.type as BankAccount['type'],
      } as BankAccount;
      await auditBankAccountChange(tx, data.audit, 'UPDATE', id, after.title, { ...existing }, { ...after });
      return after;
    };

    if (externalTx) {
      return run(externalTx);
    }
    return idempotentTransaction(run);
  }

  /**
   * v8.0.78 (TD-325): حذف در تراکنش و زیر قفل ردیف بانک (همان قفلی که ثبت تراکنش خزانه و وصول چک می‌گیرند)؛ تراکنش‌ها و
   * چک‌های حساب زیر همین قفل شمرده می‌شوند. پیش‌تر حذف بی‌قفل بود و حساب در میانه ثبت دریافت با تراکنش فعال حذف می‌شد،
   * و حسابی که چک وصول‌شده یا صادرشده داشت هم حذف می‌شد.
   */
  static async deleteBankAccount(id: number, user?: { userId?: number; username?: string; audit?: TreasuryAuditActor }): Promise<{ success: boolean }> {
    return idempotentTransaction(async (tx) => {
      const [existing] = await tx.select().from(bankAccounts)
        .where(and(eq(bankAccounts.id, id), eq(bankAccounts.isDeleted, 0)))
        .for('update');
      if (!existing) throw new NotFoundError('حساب بانکی یا صندوق یافت نشد');

      const hasTx = await tx.select({ id: treasuryTransactions.id }).from(treasuryTransactions).where(eq(treasuryTransactions.bankAccountId, id)).limit(1);
      if (hasTx.length > 0) {
        throw new BusinessLogicError('برای این حساب بانکی/صندوق تراکنش ثبت شده است و امکان حذف آن وجود ندارد');
      }
      const hasCheque = await tx.select({ id: cheques.id }).from(cheques)
        // v12: a cheque whose clearing into this account was taken back moved its money too (`chequeClearingUndo.ts`)
        .where(or(
          and(eq(cheques.bankAccountId, id), eq(cheques.isDeleted, 0)),
          sql`${cheques.statusHistory} @> ${JSON.stringify([{ undone: { bankAccountId: id } }])}::jsonb`,
        )).limit(1);
      if (hasCheque.length > 0) {
        throw new BusinessLogicError('برای این حساب بانکی/صندوق چک ثبت شده است و امکان حذف آن وجود ندارد');
      }

      // v9.0.70 (TD-503، ت۹): اسناد مانده اول دوره در همان تراکنش بی‌اثر می‌شوند؛ سند قطعی حذف را رد می‌کند
      await voidBankOpeningVouchers(tx, existing, user);
      await tx.update(bankAccounts).set({ isDeleted: 1 }).where(eq(bankAccounts.id, id));
      // v9.0.40 (TD-447، ت۵): فرایند در جریان حساب حذف‌شده در همان تراکنش بسته می‌شود
      await terminateEntityWorkflows(tx, {
        entityType: 'bank_account', entityId: id, actionKey: 'terminate', actionTitle: 'بستن فرایند با حذف حساب خزانه', comment: 'حذف حساب خزانه',
      });
      // v10.0.262 (TD-934): ممیزی حذف با ردیف پیش از حذف، با `tx` همین حذف
      await auditBankAccountChange(tx, user?.audit, 'DELETE', id, existing.title, { ...existing }, null);
      return { success: true };
    });
  }
}
