import { dryRunNumber } from '../../lib/dryRunNumbering.js';
import { maybeStartEntityWorkflow, terminateEntityWorkflows } from '../system/entityWorkflowPort.js';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { accounts, costCenters, journalVouchers, journalVoucherItems } from '../../db/schema.js';
import { eq, desc, asc, and, sql, inArray } from 'drizzle-orm';
import type { JournalVoucher, JournalVoucherItem, FinancialAttachment } from '../../types.js';
import { VOUCHER_PAGE_MAX, VOUCHER_PAGE_SIZE, type JournalVoucherPage, type VoucherStatusCounts } from '../../lib/accounting/voucherList.js';
import { updateRequestContext } from '../../lib/requestContext.js';
import { logActivity } from '../../lib/auditLogger.js';
import { fin, type DecimalValue } from '../../lib/financialDecimal.js';
import { money, moneyOr } from '../../lib/money.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { NotFoundError, ValidationError, UnbalancedVoucherError, BusinessLogicError, ConflictError, ForbiddenError } from '../../errors/customErrors.js';
import { voucherAuditSnapshot } from './accountingAudit.js';
import { FiscalPeriodService } from './fiscalPeriod.service.js';
import { ACCOUNTS_LOCKED } from '../../lib/accounting/accountingLock.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { lockedPeriodRefusal } from './accountingLock.service.js';
import { AttachmentStorageService } from '../attachments/attachmentStorage.service.js';
import { assertVoucherRowsBalanced, automaticRowRate, isVoucherBalancedForFinalize, resolveManualVoucherRows } from './voucherRowBalance.js';

// v7.0.49 (audit P2-5): ثابت یگانه تلورانس تراز؛ v7.0.76 به src/lib/voucherBalance.ts منتقل شد تا فرم‌ها هم آن را بخوانند
import { VOUCHER_BALANCE_TOLERANCE } from '../../lib/voucherBalance.js';
import { assertPostingAccounts } from './postingAccounts.js';
import { assertManualControlRows, assertMayChangeControlVoucher, resolveManualRowDetails, type ControlAdjustment } from './manualVoucherRows.js';
import { assertManualVoucherDate } from './manualVoucherDate.js';
import { assertCostCenterRows, carryCostCenters } from './costCenters/costCenterRows.js';
import { isReversalReference } from '../../lib/accounting/voucherSource.js';
import { assertNoFixedAssetOnCheque, assertNoFixedAssetOnVoucher } from './fixedAssets/assetVouchers.js';
import { assertVoucherWithoutSource, voucherActiveReversals, voucherSourceKinds } from './voucherSource.js';
import { assertManualApprovedCreateAllowed, assertNotApprovedByMaker, makerApprovalRefusal } from './voucherMakerChecker.js';
import { checkOccVersion } from '../../lib/occHelper.js';
import { assertInvoiceApproved, awaitingInvoiceMessage, invoicesAwaitingApproval } from './invoiceApprovalGate.js';
import { voucherMakerNames } from './voucherMakerNames.js';
import type { BatchFinalizeResult } from '../../lib/accounting/voucherBatch.js';
import { voucherListConditions, type VoucherListFilterParams } from './voucherListFilter.js';
import { assertVoucherNotInWorkflow, voucherInWorkflowMessage, vouchersInOpenWorkflow } from './voucherWorkflowLock.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
export { VOUCHER_BALANCE_TOLERANCE };

/** v7.0.72 (audit P3-5): حداکثر ردیف در هر INSERT چندردیفی (۱۲ پارامتر در هر ردیف، زیر سقف ۶۵۵۳۵ پارامتر PostgreSQL) */
const VOUCHER_ITEM_INSERT_CHUNK = 500;

/** v7.0.72 (audit P3-5): ردیف‌های سند حسابداری با INSERT چندردیفی (قبلاً یک INSERT برای هر ردیف) */
async function insertVoucherItems(tx: DbExecutor, rows: Array<typeof journalVoucherItems.$inferInsert>): Promise<void> {
  for (let i = 0; i < rows.length; i += VOUCHER_ITEM_INSERT_CHUNK) {
    await tx.insert(journalVoucherItems).values(rows.slice(i, i + VOUCHER_ITEM_INSERT_CHUNK));
  }
}

/** v9.0.40 (TD-447، ت۵): فرایندهای در جریان سند حسابداری (هر دو نام نوع) با حذف یا ابطال آن بسته می‌شوند */
async function terminateVoucherWorkflows(tx: DbExecutor, voucherId: number, comment: string, userId?: number, userName?: string): Promise<void> {
  for (const entityType of ['journal_voucher', 'voucher']) {
    await terminateEntityWorkflows(tx, { entityType, entityId: voucherId, actionKey: 'terminate', actionTitle: 'بستن فرایند با حذف سند حسابداری', comment, userId, userName });
  }
}

/** v12: a draft reversal takes effect when it is approved, so the voucher it reverses leaves its workflow then (as at an approved reversal) */
async function closeReversedVoucherWorkflow(
  tx: DbExecutor, reversal: { status: string | null; referenceId: number | null; referenceNumber: string | null }, userId?: number, userName?: string,
): Promise<void> {
  if (reversal.status !== 'draft' || !reversal.referenceId || !isReversalReference(reversal.referenceNumber)) return;
  await terminateVoucherWorkflows(tx, reversal.referenceId, 'برگشت سند حسابداری', userId, userName);
}

export class VoucherService {
  static async getNextVoucherNumber(tx?: DbExecutor): Promise<number> {
    // v11 history import: a preview takes a placeholder below zero, so the rolled-back preview leaves no gap in the sequence
    const placeholder = dryRunNumber();
    if (placeholder !== null) return placeholder;
    const executor = tx || orm;
    const result = await executor.execute(sql`SELECT nextval('journal_voucher_number_seq') AS num`);
    return Number(result.rows?.[0]?.num);
  }

  /**
   * Check whether the fiscal year corresponding to the voucher date is closed.
   * If closed, operations modifying or creating vouchers are prohibited.
   * v7.0.49 (audit P2-5): وضعیت از جدول fiscal_periods (نه LIKE روی شماره مرجع اسناد اختتامیه)؛ با tx ردیف سال
   * تا پایان تراکنش FOR SHARE قفل می‌شود تا بستن همزمان همان سال منتظر این سند بماند.
   * v12: a day up to the lock date of the accounts is refused too, except for the vouchers of a year closing (`yearEnd`).
   */
  static async checkFiscalPeriodOpen(date: string, tx?: DbExecutor, options: { yearEnd?: boolean } = {}): Promise<void> {
    await FiscalPeriodService.assertOpen(date, tx, options);
  }

  /**
   * v12: for a list of vouchers: the reason one of them stays as it is because its day is locked, or null. Its year is still
   * asserted open, which holds the year row to the end of the transaction.
   */
  private static async lockedDayRefusal(voucher: { date: string; voucherNumber: string | number }, tx: DbExecutor): Promise<string | null> {
    await this.checkFiscalPeriodOpen(voucher.date, tx, { yearEnd: true });
    const refusal = await lockedPeriodRefusal(voucher.date, tx);
    // who may write there is asked for one reason for the whole list, before anything of it is done
    if (refusal?.reasonOpens) {
      throw new ConflictError(
        `هیچ سندی از این فهرست تأیید یا قطعی نشد، چون سند شماره «${toPersianDigits(String(voucher.voucherNumber))}» در روزهای قفل‌شده است. آن را از فهرست بردارید یا دلیل ثبت در آن روز را بنویسید.`,
        { lockDate: refusal.lockDate, voucherNumber: voucher.voucherNumber }, ACCOUNTS_LOCKED,
      );
    }
    return refusal?.message ?? null;
  }

  /** v12: the same question for a whole filter: no reason is asked for and nothing stops the rest; the year and the lock date are held */
  private static async closedDayRefusal(date: string, tx: DbExecutor): Promise<string | null> {
    if (await FiscalPeriodService.isClosedShared(date, tx)) return 'سال مالی سند بسته است';
    return await FiscalPeriodService.isLocked(date.slice(0, 10), tx, { hold: true }) ? 'تاریخ سند در روزهای قفل‌شده است' : null;
  }

  /**
   * Helper to check if a specific date or fiscal period is closed.
   */
  static async isPeriodClosed(date: string, tx?: DbExecutor): Promise<boolean> {
    return FiscalPeriodService.isClosed(date, tx);
  }

  static async getJournalVouchers(params: VoucherListFilterParams & { page?: number; limit?: number; status?: string }): Promise<JournalVoucherPage> {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.max(1, Math.min(VOUCHER_PAGE_MAX, Number(params.limit) || VOUCHER_PAGE_SIZE));
    const offset = (page - 1) * limit;

    // v9.0.115 (TD-565): شمارنده‌های وضعیت با همه صافی‌ها جز خود وضعیت شمرده می‌شوند (برگه‌های وضعیت فهرست اسناد)
    const conditions = voucherListConditions(params);
    const status = params.status && params.status !== 'all' ? params.status : null;

    const countRows = await orm.select({ status: journalVouchers.status, count: sql<string>`count(*)::text` })
      .from(journalVouchers)
      .where(and(...conditions))
      .groupBy(journalVouchers.status);
    const statusCounts: VoucherStatusCounts = { draft: 0, approved: 0, permanent: 0 };
    let total = 0;
    for (const row of countRows) {
      const count = Number(row.count) || 0;
      if (row.status === 'draft' || row.status === 'approved' || row.status === 'permanent') statusCounts[row.status] = count;
      if (status === null || row.status === status) total += count;
    }

    if (status !== null) conditions.push(eq(journalVouchers.status, status));
    const whereClause = and(...conditions);

    const rawList = await orm.select()
      .from(journalVouchers)
      .where(whereClause)
      .orderBy(desc(journalVouchers.voucherNumber))
      .limit(limit)
      .offset(offset);

    // Fetch items for each voucher
    const voucherIds = rawList.map(v => v.id);
    let itemsMap = new Map<number, JournalVoucherItem[]>();

    if (voucherIds.length > 0) {
      const rawItems = await orm.select({
        id: journalVoucherItems.id,
        voucherId: journalVoucherItems.voucherId,
        accountId: journalVoucherItems.accountId,
        accountCode: accounts.code,
        accountName: accounts.name,
        accountLevel: accounts.level,
        rowOrder: journalVoucherItems.rowOrder,
        detailedType: journalVoucherItems.detailedType,
        detailedId: journalVoucherItems.detailedId,
        detailedName: journalVoucherItems.detailedName,
        debit: journalVoucherItems.debit,
        credit: journalVoucherItems.credit,
        currency: journalVoucherItems.currency,
        exchangeRate: journalVoucherItems.exchangeRate,
        description: journalVoucherItems.description,
        costCenterId: journalVoucherItems.costCenterId,
        costCenterName: costCenters.name,
      })
      .from(journalVoucherItems)
      .innerJoin(accounts, eq(accounts.id, journalVoucherItems.accountId))
      .leftJoin(costCenters, eq(costCenters.id, journalVoucherItems.costCenterId))
      .where(and(inArray(journalVoucherItems.voucherId, voucherIds), eq(journalVoucherItems.isDeleted, 0)))
      .orderBy(asc(journalVoucherItems.rowOrder));

      for (const item of rawItems) {
        const list = itemsMap.get(item.voucherId) || [];
        list.push({
          ...item,
          // قرارداد API: مبلغ در پاسخ عدد است (P2-6)
          debit: item.debit.toNumber(),
          credit: item.credit.toNumber(),
          exchangeRate: item.exchangeRate?.toNumber() ?? null,
          detailedType: item.detailedType as JournalVoucherItem['detailedType'],
          detailed_type: item.detailedType as JournalVoucherItem['detailedType'],
          account_id: item.accountId,
          voucher_id: item.voucherId,
          row_order: item.rowOrder ?? 1,
        } as JournalVoucherItem);
        itemsMap.set(item.voucherId, list);
      }
    }

    const sourceKinds = await voucherSourceKinds(orm, voucherIds); // v9.0.294 (TD-552، ت۸)
    const reversals = await voucherActiveReversals(orm, rawList); // v10.0.x (TD-1239)
    const makerNames = await voucherMakerNames(orm, rawList.map(v => v.createdById)); // TD-1230
    const inWorkflow = await vouchersInOpenWorkflow(orm, voucherIds); // v10.1.11 (TD-1263)
    const awaitingInvoices = await invoicesAwaitingApproval(orm, voucherIds); // v12 request 23
    const data: JournalVoucher[] = rawList.map(v => ({
      ...v,
      awaitingInvoice: awaitingInvoices.get(v.id) ?? null,
      inWorkflow: inWorkflow.has(v.id),
      sourceKind: sourceKinds.get(v.id) ?? null,
      reversedByVoucherNumber: reversals.get(v.id)?.voucherNumber ?? null,
      reversalPending: reversals.get(v.id)?.pending ?? false,
      createdByName: (v.createdById && makerNames.get(v.createdById)) || null,
      voucher_number: v.voucherNumber,
      manual_voucher_number: v.manualVoucherNumber || '',
      voucher_type: v.voucherType as JournalVoucher['voucherType'],
      voucherType: v.voucherType as JournalVoucher['voucherType'],
      status: v.status as JournalVoucher['status'],
      total_debit: v.totalDebit.toNumber(),
      total_credit: v.totalCredit.toNumber(),
      totalDebit: v.totalDebit.toNumber(),
      totalCredit: v.totalCredit.toNumber(),
      referenceModule: (v.referenceModule || 'manual') as JournalVoucher['referenceModule'],
      reference_module: (v.referenceModule || 'manual') as JournalVoucher['referenceModule'],
      reference_id: v.referenceId,
      reference_number: v.referenceNumber || '',
      created_by_username: v.createdByUsername || '',
      items: itemsMap.get(v.id) || []
    } as JournalVoucher));

    return { data, total, page, limit, statusCounts };
  }

  static async getJournalVoucherById(id: number, tx?: DbExecutor): Promise<JournalVoucher> {
    const executor = tx || orm;
    const [v] = await executor.select().from(journalVouchers)
      .where(and(eq(journalVouchers.id, id), eq(journalVouchers.isDeleted, 0)));
    if (!v) throw new NotFoundError('سند حسابداری یافت نشد');

    const rawItems = await executor.select({
      id: journalVoucherItems.id,
      voucherId: journalVoucherItems.voucherId,
      accountId: journalVoucherItems.accountId,
      accountCode: accounts.code,
      accountName: accounts.name,
      accountLevel: accounts.level,
      rowOrder: journalVoucherItems.rowOrder,
      detailedType: journalVoucherItems.detailedType,
      detailedId: journalVoucherItems.detailedId,
      detailedName: journalVoucherItems.detailedName,
      debit: journalVoucherItems.debit,
      credit: journalVoucherItems.credit,
      currency: journalVoucherItems.currency,
      exchangeRate: journalVoucherItems.exchangeRate,
      description: journalVoucherItems.description,
      costCenterId: journalVoucherItems.costCenterId,
      costCenterName: costCenters.name,
    })
    .from(journalVoucherItems)
    .innerJoin(accounts, eq(accounts.id, journalVoucherItems.accountId))
    .leftJoin(costCenters, eq(costCenters.id, journalVoucherItems.costCenterId))
    .where(and(eq(journalVoucherItems.voucherId, id), eq(journalVoucherItems.isDeleted, 0)))
    .orderBy(asc(journalVoucherItems.rowOrder));
    const sourceKind = (await voucherSourceKinds(executor, [id])).get(id) ?? null; // v9.0.294 (TD-552، ت۸)
    const reversal = (await voucherActiveReversals(executor, [v])).get(id); // v10.0.x (TD-1239)
    const makerNames = await voucherMakerNames(executor, [v.createdById]); // TD-1230
    const inWorkflow = (await vouchersInOpenWorkflow(executor, [id])).has(id); // v10.1.11 (TD-1263)

    const awaitingInvoice = (await invoicesAwaitingApproval(executor, [id])).get(id) ?? null; // v12 request 23

    return {
      ...v,
      inWorkflow,
      awaitingInvoice,
      sourceKind,
      reversedByVoucherNumber: reversal?.voucherNumber ?? null,
      reversalPending: reversal?.pending ?? false,
      createdByName: (v.createdById && makerNames.get(v.createdById)) || null,
      attachments: (Array.isArray(v.attachments) ? v.attachments : []) as FinancialAttachment[],
      description: v.description || '',
      voucher_number: v.voucherNumber,
      manual_voucher_number: v.manualVoucherNumber || '',
      voucher_type: v.voucherType as JournalVoucher['voucherType'],
      voucherType: v.voucherType as JournalVoucher['voucherType'],
      status: v.status as JournalVoucher['status'],
      total_debit: v.totalDebit.toNumber(),
      total_credit: v.totalCredit.toNumber(),
      totalDebit: v.totalDebit.toNumber(),
      totalCredit: v.totalCredit.toNumber(),
      referenceModule: (v.referenceModule || 'manual') as JournalVoucher['referenceModule'],
      reference_module: (v.referenceModule || 'manual') as JournalVoucher['referenceModule'],
      reference_id: v.referenceId,
      reference_number: v.referenceNumber || '',
      created_by_username: v.createdByUsername || '',
      items: rawItems.map(item => ({
        ...item,
        debit: item.debit.toNumber(),
        credit: item.credit.toNumber(),
        exchangeRate: item.exchangeRate?.toNumber() ?? null,
        detailedType: item.detailedType as JournalVoucherItem['detailedType'],
        detailed_type: item.detailedType as JournalVoucherItem['detailedType'],
        account_id: item.accountId,
        voucher_id: item.voucherId,
        row_order: item.rowOrder ?? 1,
      } as JournalVoucherItem))
    };
  }

  static async createJournalVoucher(data: {
    date: string;
    voucherType?: JournalVoucher['voucherType'];
    status?: 'draft' | 'approved' | 'permanent';
    manualVoucherNumber?: string;
    description: string;
    referenceModule?: 'manual' | 'invoice' | 'payroll' | 'cheque' | 'treasury' | 'inventory' | string;
    referenceId?: number | null;
    referenceNumber?: string;
    /** v7.0.31 (TD-193): فقط برای اسناد صادرشده توسط VoucherSync برای یک سند انبار/فاکتور */
    sourceDocumentId?: number | null;
    /** TD-242: فقط برای سند صادرشده توسط VoucherSync برای یک فیش حقوقی */
    sourcePayrollId?: number | null;
    /** v8.0.19 (TD-271): چکی که این سند در چرخه عمر آن صادر می‌شود */
    sourceChequeId?: number | null;
    sourceBomAllocationId?: number | null;
    /** v9.0.159 (TD-545): فقط برای اسناد اختتامیه و افتتاحیه‌ای که بستن سال مالی صادر می‌کند */
    sourceFiscalYear?: number | null;
    currency?: string;
    attachments?: unknown[];
    userId?: number;
    username?: string;
    /** v9.0.190 (TD-551، ت۷): سند دستی از مسیر اسناد؛ فقط مسیر آن را می‌گذارد، هرگز از بدنه درخواست */
    manualEntry?: boolean;
    /** v11 phase 6.1b (M3): a manual voucher on a control account; the route sets the permission, never the body */
    controlAdjustment?: ControlAdjustment;
    items: {
      accountId: number;
      detailedType?: 'none' | 'customer' | 'personnel' | 'project' | 'bank_account' | 'other' | 'supplier' | string;
      detailedId?: number | null;
      detailedName?: string;
      debit: DecimalValue;
      credit: DecimalValue;
      currency?: string;
      exchangeRate?: DecimalValue;
      description?: string;
      costCenterId?: number | null;
    }[];
  }, externalTx?: DbExecutor): Promise<JournalVoucher> {
    if (!data.items || data.items.length < 2) {
      throw new ValidationError('سند حسابداری دوطرفه باید حداقل شامل دو ردیف (بدهکار و بستانکار) باشد');
    }

    // Verify double-entry balance — v7.0.49 (audit P2-5): آستانه واحد VOUCHER_BALANCE_TOLERANCE در ثبت و قطعی‌سازی؛
    // v9.0.190 (TD-551، ت۷): سند چندارزی به ریال و سند دستی با ارز و نرخ قطعی هر ردیف
    const manualRows = data.manualEntry ? resolveManualVoucherRows(data.items, data.currency) : null;
    const balancedRows = manualRows?.rows ?? data.items;
    const { sumDebit, sumCredit } = manualRows?.totals ?? assertVoucherRowsBalanced(data.items, data.currency);

    const executeWork = async (tx: DbExecutor) => {
      // v7.0.137 (TD-248): تاریخ سند میلادی ISO؛ ورودی شمسی یا ارقام فارسی تبدیل و نامعتبر 422 (پیش‌تر خام ذخیره می‌شد)
      const voucherDate = requireStorageDate(data.date, 'تاریخ سند') || (await businessTodayIsoDate());

      // Check if fiscal year is closed
      // v7.0.49 (audit P2-5): اسناد اختتامیه هم بررسی می‌شوند؛ در فرایند بستن سال، سال تا پایان همان تراکنش باز
      // است و پس از بستن هیچ سندی (از جمله سند از نوع اختتامیه) وارد آن نمی‌شود
      await this.checkFiscalPeriodOpen(voucherDate, tx, { yearEnd: data.sourceFiscalYear != null });
      // v11 phase 6.1a (M9): a manual voucher is dated neither after today nor before the books' first fiscal year
      if (data.manualEntry) await assertManualVoucherDate(tx, voucherDate, 'تاریخ سند');
      // v9.0.198 (TD-549، B03-07): ردیف سند دستی فقط روی حساب فعال معین یا تفصیلیِ بی زیرحساب فعال
      if (data.manualEntry) await assertPostingAccounts(tx, balancedRows.map(item => item.accountId));
      // v11 phase 6.1b (M3): a control account only with the permission and a reason; each detail a live record of its type
      const controlReason = data.manualEntry ? await assertManualControlRows(tx, balancedRows, data.controlAdjustment ?? { mayAdjust: false }) : '';
      const items = data.manualEntry ? await resolveManualRowDetails(tx, balancedRows) : balancedRows;
      await assertCostCenterRows(tx, items); // v12
      // v10.0.27 (TD-965): سند دستی تأییدشده یعنی ثبت‌کننده‌اش آن را تأیید کرده است
      if (data.manualEntry && data.status === 'approved') await assertManualApprovedCreateAllowed(tx, data.userId);

      const voucherNum = await this.getNextVoucherNumber(tx);
      const [voucher] = await tx.insert(journalVouchers).values({
        manualVoucherNumber: data.manualVoucherNumber?.trim() || '',
        voucherNumber: voucherNum,
        date: voucherDate,
        voucherType: data.voucherType || 'general',
        status: data.status || 'draft',
        totalDebit: money(sumDebit),
        totalCredit: money(sumCredit),
        description: data.description.trim(),
        referenceModule: data.referenceModule || 'manual',
        referenceId: data.referenceId || null,
        referenceNumber: data.referenceNumber?.trim() || '',
        sourceDocumentId: data.sourceDocumentId ?? null,
        sourcePayrollId: data.sourcePayrollId ?? null,
        sourceChequeId: data.sourceChequeId ?? null,
        sourceBomAllocationId: data.sourceBomAllocationId ?? null,
        sourceFiscalYear: data.sourceFiscalYear ?? null,
        currency: data.currency || 'IRR',
        attachments: [],
        createdById: data.userId || null,
        createdByUsername: data.username || '',
        // حوزه H (TD-308): سندی که با وضعیت «تأییدشده» ساخته می‌شود تأییدکننده‌اش (ثبت‌کننده) را دارد
        approvedById: data.status === 'approved' ? (data.userId || null) : null,
        controlReason,
      }).returning();
      // v7.0.56 (audit P2-9): فایل پیوست‌ها روی دیسک؛ ستون attachments فقط فراداده
      voucher.attachments = await AttachmentStorageService.attachToNewRecord(tx, 'journal_voucher', voucher.id, data.attachments, data.username);

      updateRequestContext({ entityId: `voucher:${voucherNum}`, transactionId: `vch_num_${voucherNum}` });

      // Insert items
      await insertVoucherItems(tx, items.map((item, idx) => ({
        voucherId: voucher.id,
        accountId: item.accountId,
        rowOrder: idx + 1,
        detailedType: item.detailedType || 'none',
        detailedId: item.detailedId || null,
        detailedName: item.detailedName?.trim() || '',
        debit: money(item.debit),
        credit: money(item.credit),
        currency: item.currency || 'IRR',
        exchangeRate: money(automaticRowRate(item, idx)),
        description: item.description?.trim() || data.description.trim(),
        costCenterId: item.costCenterId || null,
      })));

      // v10.1.11 (TD-1263, D-06 part B, decision ت۶): a manual draft enters the active journal voucher workflow in its own
      // create transaction (before, only the browser's «آغاز گردش کار» started it); automatic vouchers never do
      if (data.manualEntry && voucher.status === 'draft') {
        await maybeStartEntityWorkflow({ entityType: 'journal_voucher', entityId: voucher.id, userId: data.userId, userName: data.username, tx });
      }

      return voucher.id;
    };

    const createdVoucherId = externalTx ? await executeWork(externalTx) : await idempotentTransaction(async (tx) => await executeWork(tx));

    return this.getJournalVoucherById(createdVoucherId, externalTx);
  }

  static async updateJournalVoucher(id: number, data: {
    date?: string;
    voucherType?: 'general' | 'opening' | 'closing' | 'sales' | 'purchase' | 'treasury' | 'payroll' | 'adjustment';
    manualVoucherNumber?: string;
    description?: string;
    status?: 'draft' | 'approved' | 'permanent';
    attachments?: unknown[];
    /** v9.0.190 (TD-551، ت۷): ویرایش سند دستی از مسیر اسناد؛ فقط مسیر آن را می‌گذارد */
    manualEntry?: boolean;
    /** v9.0.295 (TD-555، B03-13): نسخه‌ای که ویرایشگر خوانده است؛ مسیر اسناد آن را الزامی می‌خواهد */
    expectedVersion?: number;
    /** v10.0.27 (TD-965): ویرایشگر؛ ثبت‌کننده سند دستی آن را تأیید نمی‌کند */
    userId?: number;
    /**
     * v11 phase 6.1b (M3): the rows sent replace the voucher's rows, under the rule of `createJournalVoucher` over the sent
     * and the replaced rows; a header edit of a voucher with a control row needs the permission too
     */
    controlAdjustment?: ControlAdjustment;
    items?: {
      accountId: number;
      detailedType?: 'none' | 'customer' | 'personnel' | 'project' | 'bank_account' | 'other' | 'supplier' | string;
      detailedId?: number | null;
      detailedName?: string;
      debit: DecimalValue;
      credit: DecimalValue;
      currency?: string;
      exchangeRate?: DecimalValue;
      description?: string;
      costCenterId?: number | null;
    }[];
  }, externalTx?: DbExecutor): Promise<JournalVoucher> {
    const executeWork = async (tx: DbExecutor) => {
      // v9.0.295 (TD-555، B03-13): سند حذف‌شده خوانده نمی‌شود؛ پیش‌تر ویرایش آن ردیف‌های زنده زیر سند حذف‌شده می‌نوشت و ۴۰۴ می‌داد
      const [existing] = await tx.select().from(journalVouchers)
        .where(and(eq(journalVouchers.id, id), eq(journalVouchers.isDeleted, 0))).for('update');
      if (!existing) throw new NotFoundError('سند حسابداری یافت نشد');
      // v9.0.294 (TD-552، ت۸): سند منشأدار از صفحه اسناد ویرایش نمی‌شود؛ صدور دوباره سند پیش‌نویس از منشأ (VoucherSync) آزاد است
      if (data.manualEntry) await assertVoucherWithoutSource(tx, existing, 'ویرایش نمی‌شود');
      if (data.items) await assertNoFixedAssetOnVoucher(tx, existing);
      if (data.manualEntry && existing.status === 'draft' && isReversalReference(existing.referenceNumber)) {
        throw new ConflictError(`سند شماره «${existing.voucherNumber}» برگشت سند دیگری است و ویرایش نمی‌شود؛ اگر نادرست است حذفش کنید و برگشت را دوباره بزنید.`, undefined, 'VOUCHER_REVERSAL_LOCKED');
      }
      // v9.0.295 (TD-555): نسخه کهنه ۴۰۹ OCC_CONFLICT؛ پیش‌تر ذخیره دوم دو حسابدار ذخیره اول را بی‌صدا پاک می‌کرد
      if (data.expectedVersion !== undefined) {
        checkOccVersion(existing, { entityType: 'journal_voucher', entityId: id, expectedVersion: data.expectedVersion });
      }
      // P2-03: انجماد اسناد تاییدشده (approved) و دائم (permanent) — ویرایش مستقیم منحصراً برای اسناد با وضعیت پیش‌نویس (draft) مجاز است
      if (existing.status !== 'draft') {
        const statusLabel = existing.status === 'approved' ? 'تاییدشده' : existing.status === 'permanent' ? 'دائم و قطعی' : existing.status;
        throw new BusinessLogicError(
          `اسناد با وضعیت «${statusLabel}» به دلیل رعایت الزامات تغییرناپذیری دفتر روزنامه قابل ویرایش مستقیم نیستند. برای اعمال هرگونه تغییر، منحصراً از فرایند استاندارد «صدور سند اصلاحی» یا «ابطال سند» استفاده کنید.`
        );
      }

      const updatedDate = data.date ? (requireStorageDate(data.date, 'تاریخ سند') || undefined) : undefined;

      // v12: a draft leaves its day as much as it enters one, so both must be open
      await this.checkFiscalPeriodOpen(existing.date, tx);
      if (updatedDate) {
        if (updatedDate !== existing.date) await this.checkFiscalPeriodOpen(updatedDate, tx);
        if (data.manualEntry) await assertManualVoucherDate(tx, updatedDate, 'تاریخ سند');
      }

      let sumDebit = fin(existing.totalDebit);
      let sumCredit = fin(existing.totalCredit);
      let controlReason: string | undefined;
      const replacesRows = Boolean(data.items && data.items.length >= 2);
      // v11 phase 6.1b (M3, review of #407): a header edit of a voucher with a control row is an adjustment too
      if (data.manualEntry && !replacesRows) await assertMayChangeControlVoucher(tx, id, data.controlAdjustment?.mayAdjust === true);

      if (data.items && replacesRows) {
        // v9.0.190 (TD-551، ت۷): ارز ردیف بی ارز، ارز ذخیره‌شده سند است (سرآیند در ویرایش عوض نمی‌شود)
        const manualRows = data.manualEntry ? resolveManualVoucherRows(data.items, existing.currency) : null;
        const balancedRows = manualRows?.rows ?? data.items;
        ({ sumDebit, sumCredit } = manualRows?.totals ?? assertVoucherRowsBalanced(data.items, existing.currency));
        if (data.manualEntry) await assertPostingAccounts(tx, balancedRows.map(item => item.accountId)); // v9.0.198 (TD-549)
        // v11 phase 6.1b (M3): as at registration, over the sent rows and the rows they replace; new rows bring their reason
        if (data.manualEntry) {
          const replaced = await tx.select({ accountId: journalVoucherItems.accountId }).from(journalVoucherItems)
            .where(and(eq(journalVoucherItems.voucherId, id), eq(journalVoucherItems.isDeleted, 0)));
          controlReason = await assertManualControlRows(tx, balancedRows, data.controlAdjustment ?? { mayAdjust: false }, replaced);
        }
        const items = data.manualEntry ? await resolveManualRowDetails(tx, balancedRows) : await carryCostCenters(tx, id, balancedRows);
        if (data.manualEntry) await assertCostCenterRows(tx, items); // v12

        // V6.0.21 (TD-157): Soft-delete old items instead of physical hard delete (RULE 09)
        await tx.update(journalVoucherItems).set({ isDeleted: 1 }).where(and(eq(journalVoucherItems.voucherId, id), eq(journalVoucherItems.isDeleted, 0)));

        await insertVoucherItems(tx, items.map((item, idx) => ({
          voucherId: id,
          accountId: item.accountId,
          rowOrder: idx + 1,
          detailedType: item.detailedType || 'none',
          detailedId: item.detailedId || null,
          detailedName: item.detailedName?.trim() || '',
          debit: money(item.debit),
          credit: money(item.credit),
          currency: item.currency || 'IRR',
          exchangeRate: money(automaticRowRate(item, idx)),
          description: item.description?.trim() || data.description || existing.description,
          costCenterId: item.costCenterId || null,
          isDeleted: 0,
        })));
      }

      const storedAttachments = data.attachments !== undefined
        ? await AttachmentStorageService.normalizeForRecord(tx, 'journal_voucher', id, data.attachments)
        : undefined;
      await tx.update(journalVouchers).set({
        ...(updatedDate ? { date: updatedDate } : {}),
        ...(data.voucherType ? { voucherType: data.voucherType } : {}),
        ...(data.manualVoucherNumber !== undefined ? { manualVoucherNumber: data.manualVoucherNumber.trim() } : {}),
        ...(data.description ? { description: data.description.trim() } : {}),
        ...(data.status ? { status: data.status } : {}),
        ...(data.userId ? { updatedById: data.userId } : {}),
        ...(storedAttachments !== undefined ? { attachments: storedAttachments } : {}),
        ...(controlReason !== undefined ? { controlReason } : {}),
        totalDebit: money(sumDebit),
        totalCredit: money(sumCredit),
        version: existing.version + 1, // v9.0.295 (TD-555)
      }).where(and(eq(journalVouchers.id, id), eq(journalVouchers.version, existing.version)));
    };

    if (externalTx) {
      await executeWork(externalTx);
    } else {
      await idempotentTransaction(async (tx) => {
        await executeWork(tx);
      });
    }

    return this.getJournalVoucherById(id, externalTx);
  }

  static async deleteJournalVoucher(
    id: number,
    /** v11 phase 6.1b (M3): `accounting.control_adjustment`, checked by the route */
    options: {
      mayAdjustControl?: boolean;
      /** v12 (full review fixes, package 2): `accounting.vouchers_approve`, checked by the route; false refuses the draft of a correction */
      mayApprove?: boolean;
    } = {},
  ): Promise<{ success: boolean }> {
    return await idempotentTransaction(async (tx) => {
      const [existing] = await tx.select().from(journalVouchers).where(and(eq(journalVouchers.id, id), eq(journalVouchers.isDeleted, 0))).for('update');
      if (!existing) throw new NotFoundError('سند حسابداری یافت نشد');
      await assertVoucherWithoutSource(tx, existing, 'حذف نمی‌شود'); // v9.0.294 (TD-552، ت۸)
      await assertNoFixedAssetOnVoucher(tx, existing);
      await this.assertNoActiveReversal(tx, existing, 'حذف نمی‌شود');
      if (existing.status === 'permanent') {
        throw new BusinessLogicError('اسناد دائم و قطعی‌شده حسابداری قابل حذف مستقیم نیستند. برای بی‌اثر کردن سند، از گزینه «صدور سند برگشتی (ابطال سند)» استفاده کنید.');
      }
      if (existing.status === 'approved') {
        throw new BusinessLogicError('اسناد تاییدشده حسابداری به دلیل اثرگذاری در دفاتر و گزارش‌ها قابل حذف مستقیم نیستند. برای حذف، ابتدا سند را به وضعیت «پیش‌نویس» برگردانید یا در صورت نیاز از «صدور سند برگشتی (ابطال سند)» استفاده کنید.');
      }
      // v12: without its replacement a correction is a plain reversal of an approved voucher, so it needs the approval key too
      if (options.mayApprove === false && existing.referenceNumber?.startsWith('CORR-V')) {
        throw new ForbiddenError(
          `سند شماره «${existing.voucherNumber}» جایگزین سندی است که برگشت خورده است؛ حذف آن، آن سند را بی جایگزین می‌گذارد و با دارندهٔ «تأیید و قطعی کردن سند حسابداری» است.`,
          { voucherId: existing.id }, 'VOUCHER_CORRECTION_DELETE_NEEDS_APPROVER',
        );
      }
      // v11 phase 6.1b (M3): after the state rules, so a voucher that may not be deleted at all says why
      await assertMayChangeControlVoucher(tx, id, options.mayAdjustControl === true);

      await this.checkFiscalPeriodOpen(existing.date, tx);

      // V6.0.21 (TD-157): Cascade soft-delete journal voucher and its line items (RULE 09)
      await tx.update(journalVouchers).set({ isDeleted: 1 }).where(eq(journalVouchers.id, id));
      await tx.update(journalVoucherItems).set({ isDeleted: 1 }).where(and(eq(journalVoucherItems.voucherId, id), eq(journalVoucherItems.isDeleted, 0)));
      // v9.0.40 (TD-447، ت۵): فرایند در جریان سند حذف‌شده در همان تراکنش بسته می‌شود
      await terminateVoucherWorkflows(tx, id, 'حذف سند حسابداری');
      return { success: true };
    });
  }

  /**
   * v8.0.2 (TD-251، تصمیم مالک محصول): بی‌اثر کردن سند حسابداری یک منشأ ابطال‌شده (سند انبار/فاکتور، تراکنش خزانه،
   * چک). سند پیش‌نویس هرگز در دفاتر تأییدشده نیامده است، پس حذف نرم می‌شود (با همان کنترل سال مالی باز)؛ سند
   * تأییدشده یا دائم مانند قبل سند معکوس می‌گیرد. پیش‌تر سند پیش‌نویس هم سند معکوس «تأییدشده» می‌گرفت و تراز آزمایشی
   * فقط سند معکوس را می‌دید (حساب دریافتنی و فروش منفی).
   */
  static async voidSourceVoucher(params: {
    voucherId: number;
    date?: string;
    reason?: string;
    userId?: number;
    username?: string;
    externalTx: DbExecutor;
    allowReversalOfReversal?: boolean;
    /** فقط بازگشایی سال مالی (v9.0.160، TD-559) */
    allowYearEndClosing?: boolean;
  }): Promise<{ action: 'deleted' | 'reversed'; reversalVoucherId: number | null }> {
    const tx = params.externalTx;
    const [existing] = await tx.select({ id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber, status: journalVouchers.status, date: journalVouchers.date })
      .from(journalVouchers)
      .where(and(eq(journalVouchers.id, params.voucherId), eq(journalVouchers.isDeleted, 0)))
      .for('update');
    if (!existing) throw new NotFoundError(`سند حسابداری با شناسه ${params.voucherId} یافت نشد.`);
    await assertNoFixedAssetOnVoucher(tx, existing);

    if (existing.status === 'draft') {
      await this.checkFiscalPeriodOpen(existing.date, tx, { yearEnd: params.allowYearEndClosing });
      await tx.update(journalVouchers).set({ isDeleted: 1 }).where(eq(journalVouchers.id, existing.id));
      await tx.update(journalVoucherItems).set({ isDeleted: 1 })
        .where(and(eq(journalVoucherItems.voucherId, existing.id), eq(journalVoucherItems.isDeleted, 0)));
      await terminateVoucherWorkflows(tx, existing.id, 'ابطال سند منشأ', params.userId, params.username);
      return { action: 'deleted', reversalVoucherId: null };
    }

    // v12: a manual reversal that still waits for approval gives way to the void of the source, which reverses the voucher now
    const waiting = await this.findActiveReversal(tx, existing, { lock: true });
    if (waiting?.status === 'draft') {
      await this.checkFiscalPeriodOpen(waiting.date, tx);
      const before = voucherAuditSnapshot(await this.getJournalVoucherById(waiting.id, tx));
      await tx.update(journalVouchers).set({ isDeleted: 1 }).where(eq(journalVouchers.id, waiting.id));
      await tx.update(journalVoucherItems).set({ isDeleted: 1 })
        .where(and(eq(journalVoucherItems.voucherId, waiting.id), eq(journalVoucherItems.isDeleted, 0)));
      await terminateVoucherWorkflows(tx, waiting.id, 'ابطال سند منشأ', params.userId, params.username);
      await logActivity({
        tx,
        userId: params.userId,
        username: params.username || 'system',
        action: 'DELETE',
        entity: 'journal_voucher',
        entityId: String(waiting.id),
        description: `حذف سند برگشتی پیش‌نویس شماره ${waiting.voucherNumber} با ابطال منشأ سند شماره ${existing.voucherNumber}`,
        details: { before },
      });
    }

    const reversal = await this.reverseVoucher({
      voucherId: existing.id,
      date: params.date,
      reason: params.reason,
      userId: params.userId,
      username: params.username,
      externalTx: tx,
      allowReversalOfReversal: params.allowReversalOfReversal,
      allowYearEndClosing: params.allowYearEndClosing,
    });
    return { action: 'reversed', reversalVoucherId: reversal?.id ?? null };
  }

  /** v12 evaluation: a cheque that comes back posts a voucher of its own, which takes its money off the account of the first */
  static async assertChequeVoucherFree(tx: DbExecutor, chequeId: number): Promise<void> {
    await assertNoFixedAssetOnCheque(tx, chequeId);
  }

  /**
   * v8.0.68 (TD-321): سند برگشتِ فعالِ یک سند — ابطال (REV-V) یا ابطال برای بازثبت (VOID-REPOST-V). هر سند فقط یک بار
   * برگشت می‌خورد؛ پیش‌تر هر مسیر فقط پیشوند خودش را می‌سنجید و «ابطال و بازثبت» پس از ابطال یا اصلاح (و برعکس) سند را دو
   * بار برمی‌گرداند. فراخواننده سند مبدأ را پیش‌تر در همان تراکنش FOR UPDATE قفل کرده است.
   * v12: `lock` locks the reversal too, for the caller that removes a draft one which may be on its way to approval
   */
  private static async findActiveReversal(tx: DbExecutor, original: { id: number; voucherNumber: string | number }, options: { lock?: boolean } = {}): Promise<{ id: number; voucherNumber: string | number; date: string; status: string | null } | undefined> {
    const query = tx.select({ id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber, date: journalVouchers.date, status: journalVouchers.status }).from(journalVouchers)
      .where(and(
        eq(journalVouchers.referenceId, original.id),
        inArray(journalVouchers.referenceNumber, [`REV-V${original.voucherNumber}`, `VOID-REPOST-V${original.voucherNumber}`]),
        eq(journalVouchers.isDeleted, 0)
      ))
      .limit(1);
    const [reversal] = options.lock ? await query.for('update') : await query;
    return reversal;
  }

  /**
   * v8.0.70 (TD-323): سندی که سند برگشت فعال دارد به پیش‌نویس برنمی‌گردد و حذف نمی‌شود؛ پیش‌تر برمی‌گشت و حذف می‌شد و سند
   * برگشت بی‌مبدأ می‌ماند (دفتر کل اثر سند را منفی نشان می‌داد).
   */
  private static async assertNoActiveReversal(tx: DbExecutor, voucher: { id: number; voucherNumber: string | number }, action: string): Promise<void> {
    const reversal = await this.findActiveReversal(tx, voucher);
    if (reversal) {
      if (reversal.status === 'draft') throw new BusinessLogicError(`سند شماره «${voucher.voucherNumber}» ${action}، چون سند برگشتی پیش‌نویس آن به شماره «${reversal.voucherNumber}» منتظر تأیید است. برای انصراف از برگشت، نخست همان سند برگشتی را حذف کنید.`);
      throw new BusinessLogicError(`سند شماره «${voucher.voucherNumber}» سند برگشت فعال به شماره «${reversal.voucherNumber}» دارد و ${action}. برای بی‌اثر کردن دوباره، سند برگشت را بررسی کنید.`);
    }
  }

  /**
   * v9.0.160 (TD-559، B03-17): سندی که بستن سال مالی صادر کرده (پیوند `source_fiscal_year`، TD-545) فقط با بازگشایی همان
   * سال برمی‌گردد. پیش‌تر نگهبان نوع `closing` را می‌سنجید: افتتاحیه دستی‌ای که فرم با نوع اختتامیه ذخیره کرده بود دیگر
   * معکوس و اصلاح نمی‌شد، و سند افتتاحیه بستن سال (نوع `opening`) به پیش‌نویس برمی‌گشت و حذف می‌شد.
   */
  private static assertNotYearEndClosing(voucher: { voucherNumber: string | number; sourceFiscalYear?: number | null }, action: string): void {
    if (voucher.sourceFiscalYear === null || voucher.sourceFiscalYear === undefined) return;
    throw new ConflictError(
      `سند شماره «${voucher.voucherNumber}» را بستن سال مالی ${voucher.sourceFiscalYear} صادر کرده است و ${action}؛ برای تغییر آن، سال ${voucher.sourceFiscalYear} را بازگشایی کنید.`,
      { sourceFiscalYear: voucher.sourceFiscalYear },
      'FISCAL_CLOSING_VOUCHER_LOCKED'
    );
  }

  /**
   * Reverse Voucher Pattern (صدور سند عکس / عطف / برگشت)
   * Inverts all debit and credit rows to completely neutralize the financial impact of a voucher.
   */
  static async reverseVoucher(
    params: {
      voucherId: number;
      date?: string;
      reason?: string;
      userId?: number;
      username?: string;
      externalTx?: DbExecutor;
      allowReversalOfReversal?: boolean;
      /** فقط بازگشایی سال مالی: سند بستن سال را برمی‌گرداند (برگشت نوع و پیوند همان سال را می‌گیرد) */
      allowYearEndClosing?: boolean;
      /** v9.0.294 (TD-552، ت۸): برگشت از صفحه اسناد حسابداری؛ سند منشأدار فقط با ابطال منشأ برمی‌گردد */
      manualEntry?: boolean;
      /** v11 phase 6.1b (M3): `accounting.control_adjustment`, checked by the route; read only with `manualEntry` */
      mayAdjustControl?: boolean;
      /**
       * v12 (full review fixes, package 2): `accounting.vouchers_approve`, checked by the route; read only with
       * `manualEntry`. Without it the reversal is a draft that another user approves, and the original stays in the books
       * until then.
       */
      mayApprove?: boolean;
    }
  ): Promise<JournalVoucher> {

    const execute = async (tx: DbExecutor): Promise<number> => {
      // TD-146: قفل سطری سخت‌گیرانه روی سند مبدأ برای جلوگیری از مسابقه همزمانی (Race Condition)
      const [original] = await tx.select().from(journalVouchers)
        .where(and(eq(journalVouchers.id, params.voucherId), eq(journalVouchers.isDeleted, 0)))
        .for('update');

      if (!original) throw new NotFoundError('سند مبدا یافت نشد یا قبلاً حذف شده است');

      // v9.0.160 (TD-559): سند بستن سال فقط با بازگشایی همان سال برمی‌گردد (پیوند، نه نوع سند)
      if (!params.allowYearEndClosing) this.assertNotYearEndClosing(original, 'مستقیم ابطال نمی‌شود');
      if (params.manualEntry) await assertVoucherWithoutSource(tx, original, 'برگشت نمی‌خورد'); // v9.0.294 (TD-552، ت۸)
      await assertNoFixedAssetOnVoucher(tx, original);
      // v8.0.70 (TD-323، قاعده TD-251): سند پیش‌نویس سند معکوس تأییدشده نمی‌گیرد؛ پیش‌تر می‌گرفت و دفاتر تأییدشده فقط
      // سند معکوس را می‌دیدند
      if (original.status === 'draft') {
        throw new BusinessLogicError(`سند پیش‌نویس شماره «${original.voucherNumber}» در دفاتر نیامده است و برگشت نمی‌خورد؛ آن را ویرایش یا حذف کنید.`);
      }

      const isReversalOfReversal = Boolean(original.referenceNumber?.startsWith('REV-V') || original.referenceNumber?.startsWith('VOID-REPOST-V'));

      // ممانعت از ابطال سندی که خود سند برگشتی است، مگر در موارد کنترل‌شده خزانه‌داری
      if (isReversalOfReversal && !params.allowReversalOfReversal) {
        throw new ConflictError(`امکان صدور سند معکوس برای سند برگشتی «${original.voucherNumber}» وجود ندارد.`);
      }

      // P2-06: تعیین شماره عطف معکوس — در صورت ابطال سند معکوس، پیشوند RE-REV اختصاص می‌یابد
      const expectedRevRef = isReversalOfReversal ? `RE-REV-V${original.voucherNumber}` : `REV-V${original.voucherNumber}`;
      const existingReversals = await tx.select().from(journalVouchers)
        .where(and(
          eq(journalVouchers.referenceId, original.id),
          eq(journalVouchers.referenceNumber, expectedRevRef),
          eq(journalVouchers.isDeleted, 0)
        ))
        .for('update');

      if (existingReversals.length > 0) {
        throw new ConflictError(existingReversals[0].status === 'draft'
          ? `سند برگشتی سند شماره «${original.voucherNumber}» با شماره «${existingReversals[0].voucherNumber}» پیش‌نویس و منتظر تأیید است؛ همان را تأیید یا حذف کنید.`
          : `برای سند شماره «${original.voucherNumber}» قبلاً سند معکوس به شماره «${existingReversals[0].voucherNumber}» صادر گردیده است و امکان ابطال مجدد وجود ندارد.`
        );
      }
      const otherReversal = isReversalOfReversal ? undefined : await this.findActiveReversal(tx, original);
      if (otherReversal) {
        throw new ConflictError(
          `برای سند شماره «${original.voucherNumber}» قبلاً سند برگشت به شماره «${otherReversal.voucherNumber}» صادر گردیده است و امکان ابطال مجدد وجود ندارد.`
        );
      }
      // v11 phase 6.1b (M3): after the state rules, so a voucher that may not be reversed at all says why
      if (params.manualEntry) await assertMayChangeControlVoucher(tx, original.id, params.mayAdjustControl === true);

      const originalItems = await tx.select().from(journalVoucherItems)
        .where(and(
          eq(journalVoucherItems.voucherId, original.id),
          eq(journalVoucherItems.isDeleted, 0)
        ))
        .orderBy(journalVoucherItems.rowOrder);

      if (!originalItems || originalItems.length === 0) {
        throw new ValidationError('سند مبدا فاقد ردیف‌های مالی برای برگشت است');
      }

      const reversalDate = requireStorageDate(params.date, 'تاریخ سند برگشت') || (await businessTodayIsoDate());

      await this.checkFiscalPeriodOpen(reversalDate, tx, { yearEnd: params.allowYearEndClosing });
      if (params.manualEntry) await assertManualVoucherDate(tx, reversalDate, 'تاریخ سند برگشت');

      const isDraft = params.manualEntry === true && params.mayApprove !== true;
      const nextNumber = await this.getNextVoucherNumber(tx);
      const reasonText = params.reason?.trim() ? ` (علت: ${params.reason.trim()})` : '';
      const desc = isReversalOfReversal
        ? `سند اصلاحی معکوسِ معکوس سند حسابداری شماره ${original.voucherNumber}${reasonText}: ${original.description}`
        : `سند برگشت/عطف سند حسابداری شماره ${original.voucherNumber}${reasonText}: ${original.description}`;

      const [voucher] = await tx.insert(journalVouchers).values({
        voucherNumber: nextNumber,
        manualVoucherNumber: '',
        date: reversalDate,
        // v9.0.160 (TD-559): برگشت سند بستن سال (بازگشایی) نوع و پیوند همان سال را می‌گیرد تا گزارش‌ها جفت را با هم بشمارند
        voucherType: original.sourceFiscalYear != null ? original.voucherType : 'adjustment',
        sourceFiscalYear: original.sourceFiscalYear ?? null,
        status: isDraft ? 'draft' : 'approved',
        approvedById: params.manualEntry && !isDraft ? params.userId || null : null,
        totalDebit: money(original.totalCredit),
        totalCredit: money(original.totalDebit),
        description: desc,
        referenceModule: original.referenceModule || 'manual',
        referenceId: original.id,
        referenceNumber: expectedRevRef,
        currency: original.currency || 'IRR',
        createdById: params.userId || null,
        createdByUsername: params.username || '',
      }).returning();

      // Invert rows: debit becomes credit, credit becomes debit
      await insertVoucherItems(tx, originalItems.map((item, idx) => ({
        voucherId: voucher.id,
        accountId: item.accountId,
        rowOrder: idx + 1,
        detailedType: item.detailedType || 'none',
        detailedId: item.detailedId || null,
        detailedName: item.detailedName || '',
        debit: money(item.credit), // Inverted
        credit: money(item.debit), // Inverted
        currency: item.currency || 'IRR',
        exchangeRate: moneyOr(item.exchangeRate, 1),
        description: `برگشت ردیف ${item.rowOrder || idx + 1}: ${item.description || original.description}`,
        costCenterId: item.costCenterId,
      })));

      // v10.1.11 (TD-1263): the reversed voucher leaves its workflow, so the page no longer shows it «در گردش کار»; a draft
      // reversal enters the voucher workflow like every manual draft, and the original leaves its own when it is approved
      if (isDraft) await maybeStartEntityWorkflow({ entityType: 'journal_voucher', entityId: voucher.id, userId: params.userId, userName: params.username, tx });
      else await terminateVoucherWorkflows(tx, original.id, 'برگشت سند حسابداری', params.userId, params.username);

      return voucher.id;
    };

    // V9-1.1: پشتیبانی از تراکنش خارجی برای اجرای اتمیک در تراکنش فراخواننده (حذف سند)
    const reversalVoucherId = params.externalTx
      ? await execute(params.externalTx)
      : await idempotentTransaction(execute);

    // V9 Phase 6: هنگام اجرا در تراکنش فراخواننده، سند معکوس هنوز commit نشده و
    // خواندن با اتصال orm آن را نمی‌بیند — بازخوانی باید با همان externalTx انجام شود.
    return this.getJournalVoucherById(reversalVoucherId, params.externalTx);
  }

  /**
   * Correction Voucher Pattern (صدور سند اصلاحی)
   * Issues a reversal voucher for the previous voucher and creates the new corrected voucher atomically.
   */
  static async correctVoucher(
    params: {
      voucherId: number;
      date?: string;
      reason: string;
      newItems: {
        accountId: number;
        detailedType?: 'none' | 'customer' | 'personnel' | 'project' | 'bank_account' | 'other' | 'supplier' | string;
        detailedId?: number | null;
        detailedName?: string;
        debit: DecimalValue;
        credit: DecimalValue;
        currency?: string;
        exchangeRate?: DecimalValue;
        description?: string;
        costCenterId?: number | null;
      }[];
      newDescription?: string;
      userId?: number;
      username?: string;
      /**
       * v11 phase 6.1b (M3): `accounting.control_adjustment`, for the original's control rows the reversal takes off and
       * the replacement's; the correction's reason is the reason of its control rows
       */
      mayAdjustControl?: boolean;
    }
  ): Promise<{ reversalVoucher: JournalVoucher; correctedVoucher: JournalVoucher; message: string }> {
    // 10.3 package 6 (TD-1386, decision t5 A): a refusal of the caller's input is a 422, as the route's schema answers it
    if (!params.reason || !params.reason.trim()) {
      throw new ValidationError('ثبت علت اصلاح سند الزامی است', undefined, 'VOUCHER_CORRECTION_REASON_REQUIRED');
    }
    if (!params.newItems || params.newItems.length < 2) {
      throw new ValidationError('سند اصلاحی باید حداقل شامل دو ردیف معتبر و تراز باشد', undefined, 'VOUCHER_CORRECTION_ROWS_REQUIRED');
    }

    const result = await idempotentTransaction(async (tx) => {
      // v8.0.68 (TD-321): سند مبدأ درون همین تراکنش قفل و زیر قفل خوانده و سنجیده می‌شود، مانند reverseVoucher. پیش‌تر
      // بیرون از تراکنش و بی‌قفل خوانده می‌شد و گارد «سند معکوس فعال قبلی» ردیفی برای قفل نداشت؛ دو اصلاح هم‌زمان (یا
      // اصلاح و ابطال هم‌زمان) هر دو پذیرفته می‌شدند و اثر سند دو بار برمی‌گشت.
      const [lockedOriginal] = await tx.select({ id: journalVouchers.id }).from(journalVouchers)
        .where(and(eq(journalVouchers.id, params.voucherId), eq(journalVouchers.isDeleted, 0)))
        .for('update');
      if (!lockedOriginal) throw new NotFoundError('سند مبدا یافت نشد یا قبلاً حذف شده است');
      const original = await this.getJournalVoucherById(params.voucherId, tx);
      // v9.0.294 (TD-552، ت۸): سند منشأدار فقط با ابطال و صدور دوباره منشأ اصلاح می‌شود
      await assertVoucherWithoutSource(tx, original, 'اصلاح نمی‌شود');
      await assertNoFixedAssetOnVoucher(tx, { id: params.voucherId, voucherNumber: original.voucherNumber });

      // C-03 & P0-06: اسناد قطعی (permanent) از نظر قانونی و سیستمی غیرقابل ابطال یا اصلاح هستند
      if (original.status === 'permanent') {
        throw new BusinessLogicError(`سند قطعی شماره «${original.voucherNumber}» غیرقابل اصلاح یا ابطال است.`);
      }

      this.assertNotYearEndClosing(original, 'مستقیم اصلاح نمی‌شود'); // v9.0.121 (TD-559)
      if (original.status === 'draft') { // v8.0.70 (TD-323)
        throw new BusinessLogicError(`سند پیش‌نویس شماره «${original.voucherNumber}» در دفاتر نیامده است و برگشت نمی‌خورد؛ آن را ویرایش یا حذف کنید.`);
      }

      if (original.referenceNumber?.startsWith('REV-V') || original.referenceNumber?.startsWith('VOID-REPOST-V')) {
        throw new ConflictError(`امکان اصلاح سند معکوس یا برگشتی «${original.voucherNumber}» وجود ندارد.`);
      }

      const correctionDate = requireStorageDate(params.date, 'تاریخ سند اصلاحی') || (await businessTodayIsoDate());
      await this.checkFiscalPeriodOpen(correctionDate, tx);
      await assertManualVoucherDate(tx, correctionDate, 'تاریخ سند اصلاحی');

      // C-03 & P0-06: گارد عدم وجود سند معکوس فعال قبلی (از v8.0.68 هر نوع برگشت، زیر قفل سند مبدأ)
      const existingReversal = await this.findActiveReversal(tx, original);
      if (existingReversal) {
        throw new ConflictError(existingReversal.status === 'draft'
          ? `سند برگشتی سند شماره «${original.voucherNumber}» با شماره «${existingReversal.voucherNumber}» پیش‌نویس و منتظر تأیید است؛ برای اصلاح، نخست همان پیش‌نویس را حذف کنید.`
          : `برای سند شماره «${original.voucherNumber}» قبلاً سند معکوس اصلاحی به شماره «${existingReversal.voucherNumber}» صادر گردیده است.`
        );
      }
      // v11 phase 6.1b (M3): after the state rules, so a voucher that may not be corrected at all says why
      await assertMayChangeControlVoucher(tx, original.id, params.mayAdjustControl === true);

      // 1. Create Reversal Voucher
      const revNumber = await this.getNextVoucherNumber(tx);
      const revDesc = `سند برگشت به علت اصلاح سند شماره ${original.voucherNumber} (${params.reason.trim()}): ${original.description}`;

      const [revVoucher] = await tx.insert(journalVouchers).values({
        voucherNumber: revNumber,
        manualVoucherNumber: '',
        date: correctionDate,
        voucherType: 'adjustment',
        status: 'approved',
        totalDebit: money(original.totalCredit),
        totalCredit: money(original.totalDebit),
        description: revDesc,
        referenceModule: original.referenceModule || 'manual',
        referenceId: original.id,
        referenceNumber: `REV-V${original.voucherNumber}`,
        currency: original.currency || 'IRR',
        createdById: params.userId || null,
        createdByUsername: params.username || '',
      }).returning();

      await insertVoucherItems(tx, original.items!.map((item, idx) => ({
        voucherId: revVoucher.id,
        accountId: item.accountId,
        rowOrder: idx + 1,
        detailedType: item.detailedType || 'none',
        detailedId: item.detailedId || null,
        detailedName: item.detailedName || '',
        debit: money(item.credit),
        credit: money(item.debit),
        currency: item.currency || 'IRR',
        exchangeRate: moneyOr(item.exchangeRate, 1),
        description: `برگشت ردیف ${item.rowOrder || idx + 1}: ${item.description || original.description}`,
        costCenterId: item.costCenterId,
      })));

      // 2. The replacement — v11 phase 3.1 (M1): a manual draft through `createJournalVoucher` (`manualEntry`), so it enters
      // the journal voucher workflow and is approved like any manual voucher: by another holder of
      // `accounting.vouchers_approve`, never by the user who corrected (`assertNotApprovedByMaker`). Before, it was inserted
      // here as `approved` with no approver, and a user who may only draft vouchers replaced an approved voucher with any
      // accounts and amounts. Its rows keep the manual voucher rules (v9.0.190, TD-551: currency of the original voucher,
      // a rate on every non-rial row, a rial balance; v9.0.198, TD-549: posting accounts only).
      const corrDesc = `سند اصلاحی جایگزین سند شماره ${original.voucherNumber} (علت: ${params.reason.trim()}): ${params.newDescription?.trim() || original.description}`;
      const corrVoucher = await this.createJournalVoucher({
        date: correctionDate,
        voucherType: original.voucherType || 'general',
        status: 'draft',
        description: corrDesc,
        referenceModule: original.referenceModule || 'manual',
        referenceId: original.id,
        referenceNumber: `CORR-V${original.voucherNumber}`,
        currency: original.currency || 'IRR',
        userId: params.userId,
        username: params.username,
        manualEntry: true,
        controlAdjustment: { mayAdjust: params.mayAdjustControl === true, reason: params.reason },
        items: params.newItems.map(item => ({ ...item, description: item.description?.trim() || corrDesc })),
      }, tx);

      // v10.1.11 (TD-1263): the corrected voucher leaves its workflow
      await terminateVoucherWorkflows(tx, original.id, 'اصلاح سند حسابداری', params.userId, params.username);

      return {
        revId: revVoucher.id,
        corrId: corrVoucher.id
      };
    });

    const reversalVoucher = await this.getJournalVoucherById(result.revId);
    const correctedVoucher = await this.getJournalVoucherById(result.corrId);

    return {
      reversalVoucher,
      correctedVoucher,
      // v11 phase 3.1 (M1): the replacement is a draft until it is approved
      message: `سند معکوس شماره #${reversalVoucher.voucherNumber} صادر شد و سند اصلاحی شماره #${correctedVoucher.voucherNumber} پیش‌نویس ثبت شد؛ پس از تأیید در دفاتر می‌آید.`
    };
  }

  /**
   * Finalize Voucher (قطعی‌سازی و تغییر وضعیت به permanent)
   * Locks the voucher permanently against any direct edits or deletions.
   */
  static async finalizeJournalVoucher(id: number, userId?: number, username?: string): Promise<JournalVoucher> {
    await idempotentTransaction(async (tx) => {
      const [existing] = await tx.select().from(journalVouchers).where(eq(journalVouchers.id, id)).for('update');
      if (!existing) throw new NotFoundError('سند حسابداری یافت نشد');
      if (existing.isDeleted === 1) throw new NotFoundError('سند حذف شده است');
      if (existing.status === 'permanent') return; // Already permanent
      await assertVoucherNotInWorkflow(tx, existing); // v10.1.11 (TD-1263)
      await assertNotApprovedByMaker(tx, existing, 'permanent', userId); // v10.0.27 (TD-965)
      await assertInvoiceApproved(tx, id); // v12 request 23

      if (!(await isVoucherBalancedForFinalize(tx, existing))) { // v9.0.190 (TD-551): سند چندارزی به ریال
        throw new UnbalancedVoucherError('امکان قطعی‌سازی سند نامتراز وجود ندارد');
      }

      await this.checkFiscalPeriodOpen(existing.date, tx); // v12: last, since it may ask for a reason

      await tx.update(journalVouchers).set({
        status: 'permanent',
        approvedById: userId || null,
      }).where(eq(journalVouchers.id, id));
      await closeReversedVoucherWorkflow(tx, existing, userId, username);
    });

    return this.getJournalVoucherById(id);
  }

  /**
   * Batch Finalize Vouchers
   * v9.0.296 (TD-556، B03-14): شمار واقعی اسناد قطعی‌شده و فهرست ردشده‌ها با دلیل (ناموجود، حذف‌شده، پیش‌تر قطعی، سال
   * مالی بسته، نامتراز). پیش‌تر `finalizedCount` تعداد شناسه‌های فرستاده‌شده بود: [پیش‌نویس، دائم، حذف‌شده، ناموجود] →
   * «۴ سند قطعی شد» در حالی که فقط یکی تغییر کرد.
   */
  static async finalizeJournalVouchers(ids: number[], userId?: number, username?: string): Promise<BatchFinalizeResult> {
    if (!ids || ids.length === 0) return { finalizedCount: 0, ids: [], refused: [] };

    // Deadlock Prevention: Always sort IDs in ascending order before row-level locking
    const sortedIds = Array.from(new Set(ids.map(Number))).filter(id => !isNaN(id) && id > 0).sort((a, b) => a - b);
    const finalized: number[] = [];
    const refused: BatchFinalizeResult['refused'] = [];

    await idempotentTransaction(async (tx) => {
      const inWorkflow = await vouchersInOpenWorkflow(tx, sortedIds); // v10.1.11 (TD-1263)
      for (const id of sortedIds) {
        const [existing] = await tx.select().from(journalVouchers).where(eq(journalVouchers.id, id)).for('update');
        if (!existing) { refused.push({ id, voucherNumber: null, reason: 'سند یافت نشد' }); continue; }
        const refuse = (reason: string) => refused.push({ id, voucherNumber: existing.voucherNumber, reason });
        if (existing.isDeleted !== 0) { refuse('سند حذف شده است'); continue; }
        if (existing.status === 'permanent') { refuse('سند پیش‌تر قطعی شده است'); continue; }
        if (inWorkflow.has(id)) { refuse(voucherInWorkflowMessage(existing.voucherNumber)); continue; }
        const makerRefusal = await makerApprovalRefusal(tx, existing, 'permanent', userId); // v10.0.27 (TD-965)
        if (makerRefusal) { refuse(makerRefusal); continue; }
        const awaiting = (await invoicesAwaitingApproval(tx, [id])).get(id); // v12 request 23
        if (awaiting) { refuse(awaitingInvoiceMessage(awaiting)); continue; }
        if (await this.isPeriodClosed(existing.date, tx)) { refuse('سال مالی سند بسته است'); continue; }
        if (!(await isVoucherBalancedForFinalize(tx, existing))) { refuse('سند تراز نیست'); continue; }
        // the last question: a reason that opens the day leaves its line in the log
        const locked = await this.lockedDayRefusal(existing, tx);
        if (locked) { refuse(locked); continue; }
        await tx.update(journalVouchers).set({
          status: 'permanent',
          approvedById: userId || null,
        }).where(eq(journalVouchers.id, id));
        await closeReversedVoucherWorkflow(tx, existing, userId, username);
        finalized.push(id);
      }
    });

    return { finalizedCount: finalized.length, ids: finalized, refused };
  }

  /**
   * Batch Approve Vouchers (draft -> approved)
   * تایید حسابداری گروهی اسناد پیش‌نویس جهت اثرگذاری در تراز آزمایشی و دفاتر رسمی
   */
  static async approveJournalVouchers(
    ids: number[], userId?: number, username?: string,
    /** v12: the versions a preview showed (`previewVoucherApproval`), by voucher id: a voucher that changed since stays a draft, and nothing stops the rest */
    shown?: ReadonlyMap<number, number>,
  ): Promise<{ approvedCount: number; ids: number[]; refused: BatchFinalizeResult['refused'] }> {
    if (!ids || ids.length === 0) return { approvedCount: 0, ids: [], refused: [] };

    // Deadlock Prevention: Always sort IDs in ascending order before row-level locking
    const sortedIds = Array.from(new Set(ids.map(Number))).filter(id => !isNaN(id) && id > 0).sort((a, b) => a - b);
    let count = 0;
    const refused: BatchFinalizeResult['refused'] = [];

    await idempotentTransaction(async (tx) => {
      const inWorkflow = await vouchersInOpenWorkflow(tx, sortedIds); // v10.1.11 (TD-1263)
      for (const id of sortedIds) {
        const [existing] = await tx.select().from(journalVouchers).where(eq(journalVouchers.id, id)).for('update');
        const refuse = (reason: string) => refused.push({ id, voucherNumber: existing?.voucherNumber ?? null, reason });
        if (!existing || existing.isDeleted !== 0 || existing.status !== 'draft') {
          if (shown) refuse('دیگر پیش‌نویس نیست');
          continue;
        }
        if (shown && shown.get(id) !== existing.version) { refuse('پس از خلاصه‌ای که دیدید ویرایش شده است'); continue; }
        if (inWorkflow.has(id)) { refuse(voucherInWorkflowMessage(existing.voucherNumber)); continue; }
        // v10.0.27 (TD-965): ثبت‌کننده سند دستی آن را تأیید نمی‌کند؛ سند او کنار گذاشته و با دلیل گزارش می‌شود
        const makerRefusal = await makerApprovalRefusal(tx, existing, 'approved', userId);
        if (makerRefusal) { refuse(makerRefusal); continue; }
        const awaiting = (await invoicesAwaitingApproval(tx, [id])).get(id); // v12 request 23
        if (awaiting) { refuse(awaitingInvoiceMessage(awaiting)); continue; }
        const locked = shown ? await this.closedDayRefusal(existing.date, tx) : await this.lockedDayRefusal(existing, tx);
        if (locked) { refuse(locked); continue; }
        await tx.update(journalVouchers).set({
          status: 'approved',
          approvedById: userId || null,
        }).where(eq(journalVouchers.id, id));
        await closeReversedVoucherWorkflow(tx, existing, userId, username);
        count++;
      }
    });

    return { approvedCount: count, ids: sortedIds, refused };
  }

  /**
   * Set Voucher Status (draft, approved, permanent)
   */
  static async setVoucherStatus(id: number, status: 'draft' | 'approved' | 'permanent', userId?: number): Promise<JournalVoucher> {
    await idempotentTransaction(async (tx) => {
      // v10.1.11 (TD-1263): the page path; a workflow step changes the status through applyVoucherStatus itself
      const [existing] = await tx.select({ id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber }).from(journalVouchers)
        .where(and(eq(journalVouchers.id, id), eq(journalVouchers.isDeleted, 0))).for('update');
      if (existing) await assertVoucherNotInWorkflow(tx, existing);
      await this.applyVoucherStatus(tx, id, status, userId);
    });
    return this.getJournalVoucherById(id);
  }

  /** v9.0.2 (TD-415): تغییر وضعیت درون تراکنش فراخواننده (اقدام پس از انتقال گردش‌کار سند حسابداری) */
  static async applyVoucherStatus(
    tx: DbExecutor, id: number, status: 'draft' | 'approved' | 'permanent', userId?: number, actingForUserId?: number,
  ): Promise<void> {
    const [existing] = await tx.select().from(journalVouchers).where(and(eq(journalVouchers.id, id), eq(journalVouchers.isDeleted, 0))).for('update');
    if (!existing) throw new NotFoundError('سند حسابداری یافت نشد');
    if (status === 'draft' && existing.status !== 'draft') {
      // v9.0.294 (TD-552، ت۸): سند منشأدار به پیش‌نویس برنمی‌گردد (صفحه اسناد و گردش کار سند)؛ پیش‌تر برمی‌گشت و ویرایش می‌شد
      await assertVoucherWithoutSource(tx, existing, 'به پیش‌نویس برنمی‌گردد');
      this.assertNotYearEndClosing(existing, 'به پیش‌نویس برنمی‌گردد'); // v9.0.121 (TD-559)
      await this.assertNoActiveReversal(tx, existing, 'به پیش‌نویس برنمی‌گردد');
      // v10.0.x (TD-1239): سند برگشت مانند خودِ برگشت و اصلاح، به پیش‌نویس هم برنمی‌گردد؛ پیش‌تر برمی‌گشت، ویرایش یا حذف
      // می‌شد و اثر سند اصلی بی‌صدا به دفاتر برمی‌گشت در حالی که سند اصلی دیگر برگشت نمی‌خورد
      if (isReversalReference(existing.referenceNumber)) {
        throw new ConflictError(`سند شماره «${existing.voucherNumber}» سند برگشت است و به پیش‌نویس برنمی‌گردد؛ برای ثبت دوباره، سند تازه بزنید.`, undefined, 'VOUCHER_REVERSAL_LOCKED');
      }
    }
    if (existing.status === 'permanent' && status !== 'permanent') {
      throw new BusinessLogicError('اسناد دائم و قطعی‌شده قابل تغییر وضعیت به پیش‌نویس یا تایید نشده نیستند. لطفاً از گزینه «صدور سند برگشتی (ابطال سند)» یا «سند اصلاحی» استفاده فرمایید.');
    }

    await assertNotApprovedByMaker(tx, existing, status, userId); // v10.0.27 (TD-965)
    // v10.1.16 (D-06 part C): a deputy approving in the maker's name is the maker approving
    if (actingForUserId && actingForUserId !== userId) await assertNotApprovedByMaker(tx, existing, status, actingForUserId);
    if (status !== 'draft') await assertInvoiceApproved(tx, id); // v12 request 23
    if (status === 'permanent') {
      if (!(await isVoucherBalancedForFinalize(tx, existing))) { // v9.0.190 (TD-551): سند چندارزی به ریال
        throw new UnbalancedVoucherError('امکان قطعی‌سازی سند نامتراز وجود ندارد');
      }
    }
    await this.checkFiscalPeriodOpen(existing.date, tx); // v12: last, since it may ask for a reason

    await tx.update(journalVouchers).set({
      status,
      approvedById: status === 'draft' ? null : (userId || existing.approvedById || null)
    }).where(eq(journalVouchers.id, id));
    if (status !== 'draft') await closeReversedVoucherWorkflow(tx, existing, userId);
  }
}

