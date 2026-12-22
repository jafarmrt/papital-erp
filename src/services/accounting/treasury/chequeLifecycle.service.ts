import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { bankAccounts, cheques, journalVouchers } from '../../../db/schema.js';
import { eq, ne, desc, asc, and, or, gte, lte, isNull, sql } from 'drizzle-orm';
import { ChartOfAccountsService } from '../chartOfAccounts.service.js';
import { AccountMappingService } from '../accountMapping.service.js';
import { VoucherService } from '../voucher.service.js';
import { validateLockOrder, LockHierarchyLevel, LockableResource } from '../../../lib/lockOrder.js';
import type { Cheque, ChequeStatus } from '../../../types.js';
import { CHEQUE_TRANSITIONS, chequeNextStatuses, chequeStatusLabel, chequeStepTakesBankAccount, isChequeClearingAccountType } from '../../../lib/treasury/chequeTransitions.js';
import { NotFoundError, ValidationError, BusinessLogicError, ConflictError } from '../../../errors/customErrors.js';
import { fin } from '../../../lib/financialDecimal.js';
import { money } from '../../../lib/money.js';

import { AttachmentStorageService } from '../../attachments/attachmentStorage.service.js';
import { requireStorageDate } from '../../../lib/storageDate.js';
import { isoToJalaliDate } from '../../../utils/calendarDate.js';
import { assertNoVoucherAllowed } from './noVoucherTreasury.js';
import { exactTreasuryAmount } from './treasuryAmount.js';
import { resolveTreasuryWriteDate } from './treasuryDate.js';
import { assertChequeDueAfterIssue, assertChequeStepAfterPrevious } from './chequeDateOrder.js';
import { sameTreasuryCurrency } from '../../../lib/treasury/treasuryCurrency.js';
import { businessTodayIsoDate } from '../../../lib/businessClock.js';
import { assertChequeClearingAccountType, requireChequeBankAccount } from './bankLinks.js';
import { normalizePartyPurpose, requireChoosableContraAccount } from './partyContraAccount.js';
import { assertPersonnelPartyId, resolveTreasuryPartyName } from './treasuryLinks.js';
import { chequePartyPosting, requireChequePartyAccount, resolveChequePartyAccountId } from './chequePartyAccount.js';
import { activeChequeVoucherIds, auditChequeDelete, auditChequeStatusChange, type ChequeAuditActor } from './chequeAudit.js';
import { auditChequeCreated } from './treasuryAudit.js';
import { assertAllocatableParty, insertAllocations, lockAndCheckAllocationTargets, normalizeAllocations, sourceAllocationViews } from './settlementAllocationWrite.js';
import { assertSettlementOutsideClosedYears } from './settlementClosedYear.js';
import { LAPSED_CHEQUE_STATUSES, type SettlementAllocationInput } from '../../../lib/treasury/settlementAllocation.js';
import { domainEventBus } from '../../events/domainEventBus.js';
import { DomainEventType, type ChequeEventPayload } from '../../events/domainEvents.js';
import { OutboxService } from '../../events/outboxService.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { foldedContains } from '../../../lib/search/searchSql.js';

// v9.0.69: جدول انتقال وضعیت چک در `src/lib/treasury/chequeTransitions.ts` است و مرورگر هم همان را می‌خواند
export { CHEQUE_TRANSITIONS };

// v9.0.105 (TD-513، B04-17): پیام‌ها نام فارسی وضعیت را دارند (`chequeStatusLabel`)، نه کد انگلیسی
// v10.1.47 (OBS-R1-61): گام‌های مجاز نوع چک را هم می‌بینند (`chequeNextStatuses`)، پس چک پرداختی به وصول نمی‌رود
export function assertChequeTransition(current: string, next: ChequeStatus, type?: string | null): void {
  if (current === next) {
    throw new ConflictError(`چک هم‌اکنون در وضعیت «${chequeStatusLabel(next)}» است — تکرار همان وضعیت مجاز نیست`);
  }
  if (!CHEQUE_TRANSITIONS[current]) {
    throw new ConflictError(`وضعیت فعلی چک («${chequeStatusLabel(current)}») نامعتبر است`);
  }
  if (type === 'paid' && next === 'in_collection') {
    throw new BusinessLogicError('چک پرداختی به وصول فرستاده نمی‌شود؛ وصول آن را با «وصول نهایی» ثبت کنید.');
  }
  // خرج چک پرداختی پیام خودش را پس از این سنجه می‌گیرد («تنها چک‌های دریافتی …»)
  const allowed = next === 'spent' ? CHEQUE_TRANSITIONS[current] : chequeNextStatuses(current, type);
  if (!allowed.includes(next)) {
    throw new BusinessLogicError(
      `انتقال وضعیت «${chequeStatusLabel(current)}» به «${chequeStatusLabel(next)}» مجاز نیست — انتقال‌های مجاز: ${allowed.map(chequeStatusLabel).join('، ') || 'هیچ'}`
    );
  }
}

/**
 * v10.0.254 (TD-970، OBS-R1-59): گام چکی که سند می‌خواهد بی حساب نگاشت‌شده رد می‌شود. پیش‌تر نبود حساب اسناد دریافتنی،
 * در جریان وصول یا پرداختنی فقط سند را جا می‌انداخت، در حالی که وضعیت چک و مانده بانک تغییر می‌کرد.
 */
function requireChequeAccounts(chequeNumber: string, step: string, ...required: unknown[]): true {
  if (required.some(acc => !acc)) {
    throw new ValidationError(
      `حساب لازم برای ثبت سند «${step}» چک ${chequeNumber} در نگاشت حساب‌ها یافت نشد؛ نگاشت اسناد دریافتنی، در جریان وصول و پرداختنی را بررسی کنید.`,
      undefined, 'CHEQUE_ACCOUNT_MAPPING_MISSING',
    );
  }
  return true;
}

/** v10.1.47 (OBS-R1-57): پیام قید `uq_cheques_sayad_number_active` در errorHandler هم همین است */
export const CHEQUE_SAYAD_TAKEN = 'CHEQUE_SAYAD_TAKEN';

/**
 * v10.1.47 (OBS-R1-57): شناسه صیادی تکراری پیش از درج با نام چک دارنده آن رد می‌شود. پیش‌تر فقط قید یکتای پایگاه‌داده آن را
 * می‌گرفت و کاربر «مقدار وارد شده تکراری است» می‌دید، بی آنکه بداند کدام فیلد.
 */
async function assertSayadNumberFree(tx: DbExecutor, sayadNumber: string): Promise<void> {
  if (!sayadNumber) return;
  const [held] = await tx.select({ chequeNumber: cheques.chequeNumber }).from(cheques)
    .where(and(eq(cheques.sayadNumber, sayadNumber), eq(cheques.isDeleted, 0))).limit(1);
  if (held) {
    throw new ConflictError(`شناسه صیادی ${sayadNumber} پیش‌تر برای چک ${held.chequeNumber} ثبت شده است.`, undefined, CHEQUE_SAYAD_TAKEN);
  }
}

export class ChequeLifecycleService {
  static async getCheques(params: {
    // v7.0.110 (TD-240): «all» یعنی بدون فیلتر نوع یا وضعیت
    type?: 'received' | 'paid' | 'all';
    status?: string;
    startDate?: string;
    endDate?: string;
    search?: string;
  }): Promise<Cheque[]> {
    const conditions = [eq(cheques.isDeleted, 0)];

    if (params.type && params.type !== 'all') {
      conditions.push(eq(cheques.type, params.type));
    }
    if (params.status && params.status !== 'all') {
      conditions.push(eq(cheques.status, params.status));
    }
    // v7.0.133 (TD-232): سررسید میلادی ISO ذخیره می‌شود؛ بازه شمسی (یا میلادی) ورودی پیش از مقایسه ISO می‌شود
    const startDate = requireStorageDate(params.startDate, 'از تاریخ سررسید');
    const endDate = requireStorageDate(params.endDate, 'تا تاریخ سررسید');
    if (startDate) {
      conditions.push(gte(cheques.dueDate, startDate));
    }
    if (endDate) {
      conditions.push(lte(cheques.dueDate, endDate));
    }
    // v11 phase 6.3p (U8): one search rule (`foldedContains`)
    const searched = foldedContains([cheques.chequeNumber, cheques.sayadNumber, cheques.partyName, cheques.bankName, cheques.drawerName], params.search);
    if (searched) conditions.push(searched);

    const rawList = await orm.select({
      id: cheques.id,
      type: cheques.type,
      chequeNumber: cheques.chequeNumber,
      sayadNumber: cheques.sayadNumber,
      bankName: cheques.bankName,
      branch: cheques.branch,
      issueDate: cheques.issueDate,
      dueDate: cheques.dueDate,
      amount: cheques.amount,
      currency: cheques.currency,
      partyType: cheques.partyType,
      partyId: cheques.partyId,
      partyName: cheques.partyName,
      status: cheques.status,
      drawerName: cheques.drawerName,
      payeeName: cheques.payeeName,
      bankAccountId: cheques.bankAccountId,
      bankAccountTitle: bankAccounts.title,
      bankAccountType: bankAccounts.type,
      voucherId: cheques.voucherId,
      description: cheques.description,
      statusHistory: cheques.statusHistory,
      attachments: cheques.attachments,
      createdAt: cheques.createdAt,
      // v11 phase 6.1t (M11): what the cheque settles on documents in parts (a bounced or returned cheque: nothing)
      allocatedAmount: sql<string>`CASE WHEN COALESCE(${cheques.status}, '') NOT IN (${sql.join(LAPSED_CHEQUE_STATUSES.map(st => sql`${st}`), sql`, `)})
        THEN (SELECT COALESCE(SUM(a.amount), 0)::text FROM settlement_allocations a WHERE a.cheque_id = ${cheques.id} AND a.is_deleted = 0)
        ELSE '0' END`,
    })
    .from(cheques)
    .leftJoin(bankAccounts, eq(bankAccounts.id, cheques.bankAccountId))
    .where(and(...conditions))
    .orderBy(asc(cheques.dueDate), desc(cheques.id));

    return rawList.map(c => ({
      ...c,
      amount: c.amount.toNumber(), // قرارداد API: مبلغ عدد (P2-6)
      allocatedAmount: fin(c.allocatedAmount ?? 0).toNumber(),
      type: c.type as Cheque['type'],
      status: c.status as Cheque['status'],
      partyType: c.partyType as Cheque['partyType'],
      cheque_number: c.chequeNumber,
      sayad_number: c.sayadNumber || '',
      bank_name: c.bankName,
      issue_date: c.issueDate,
      due_date: c.dueDate,
      party_type: c.partyType as Cheque['partyType'],
      party_id: c.partyId,
      party_name: c.partyName,
      drawer_name: c.drawerName || '',
      payee_name: c.payeeName || '',
      bank_account_id: c.bankAccountId,
      voucher_id: c.voucherId,
      statusHistory: (c.statusHistory as unknown as Cheque['statusHistory']) || [],
      status_history: (c.statusHistory as unknown as Cheque['statusHistory']) || [],
    } as Cheque));
  }

  static async createCheque(data: {
    type: 'received' | 'paid';
    chequeNumber: string;
    sayadNumber?: string;
    bankName: string;
    branch?: string;
    issueDate: string;
    dueDate: string;
    amount: number;
    currency?: string;
    partyType?: 'customer' | 'personnel' | 'supplier' | 'other';
    partyId?: number | null;
    partyName: string;
    drawerName?: string;
    payeeName?: string;
    bankAccountId?: number | null;
    description?: string;
    userId?: number;
    username?: string;
    createVoucher?: boolean;
    /** v8.0.118 (TD-409): کاربر مجوز «ثبت خزانه و چک بدون سند حسابداری» را دارد (روت می‌سنجد) */
    allowNoVoucher?: boolean;
    attachments?: unknown[];
    /** v9.0.84 (TD-497): هدف چک پرسنل و سرفصل طرف مقابل «متفرقه» و «سایر» (همان قاعده فرم خزانه، TD-507) */
    purpose?: string;
    contraAccountId?: number | null;
    /** v10.0.262 (TD-934): ممیزی ثبت چک با `tx` همین ثبت */
    audit?: ChequeAuditActor;
    /** v11 phase 6.1t (M11): the documents this cheque settles, in parts */
    allocations?: SettlementAllocationInput[];
  }): Promise<Cheque> {
    const amount = exactTreasuryAmount(data.amount, 'مبلغ چک');
    if (amount <= 0) throw new ValidationError('مبلغ چک باید بزرگتر از صفر باشد');
    const parts = normalizeAllocations(data.allocations, amount);
    assertNoVoucherAllowed(data.createVoucher, data.allowNoVoucher, 'چک');
    // v9.0.84 (TD-497، ت۲ الف): نوع طرف حساب سرفصل سند چک را تعیین می‌کند؛ پرسنل هدف و «متفرقه» سرفصل انتخابی می‌خواهند
    // بی نوع: دریافتی از مشتری و پرداختی به تأمین‌کننده (همان سندی که پیش از v9.0.84 برای هر چک صادر می‌شد)
    const partyType = data.partyType || (data.type === 'paid' ? 'supplier' : 'customer');
    const party = normalizePartyPurpose(partyType, data.purpose, data.contraAccountId);
    // v11 (tool 4): a colleague's running account moves only through the treasury form (the cheque book keeps its older purposes)
    if (party.purpose === 'colleague_account') {
      throw new ValidationError('حساب جاری همکار با چک ثبت نمی‌شود؛ آن را در خزانه با نوع «حساب جاری همکار» ثبت کنید.', undefined, 'CHEQUE_COLLEAGUE_ACCOUNT');
    }
    // v12 colleague sales part B2: a partner's account is in euros with its exchange row; a cheque is rial only
    if (party.purpose === 'partner_account') {
      throw new ValidationError('حساب جاری شریک با چک ثبت نمی‌شود؛ دریافت یا پرداخت شریک را در خزانه با نوع «حساب جاری شریک» ثبت کنید.', undefined, 'CHEQUE_PARTNER_ACCOUNT');
    }
    // v8.0.23 (TD-275، تصمیم مالک محصول — گزینه ج): چک ارزی پذیرفته نمی‌شود. جدول چک نرخ تسعیر ندارد و اسناد چک ارزی
    // با نرخ ۱ ثبت می‌شدند (۵۰ دلار = ۵۰ ریال). چک‌های ارزی ثبت‌شده پیش از این نسخه چرخه عمر خود را ادامه می‌دهند.
    if ((data.currency || 'IRR').toUpperCase() !== 'IRR') {
      throw new ValidationError('چک ارزی پذیرفته نمی‌شود؛ چک فقط به ریال ثبت می‌شود. دریافت یا پرداخت ارزی را از فرم خزانه با نرخ تسعیر ثبت کنید.');
    }
    // v7.0.133 (TD-232): تاریخ صدور و سررسید چک میلادی ISO ذخیره می‌شوند (ورودی شمسی تبدیل، نامعتبر 422)
    if (!String(data.issueDate ?? '').trim() || !String(data.dueDate ?? '').trim()) {
      throw new ValidationError('تاریخ صدور و تاریخ سررسید چک الزامی است');
    }
    // v9.0.98 (TD-506، B04-10، ت۶ الف): سند ثبت چک به تاریخ صدور است، پس صدور پس از امروز کسب‌وکار پذیرفته نیست
    // (مانند فرم خزانه). سررسید آینده همچنان مجاز است.
    const issueDate = await resolveTreasuryWriteDate(data.issueDate, 'تاریخ صدور چک');
    const dueDate = requireStorageDate(data.dueDate, 'تاریخ سررسید چک');
    assertChequeDueAfterIssue(data.type, issueDate, dueDate);
    const dueJalali = isoToJalaliDate(dueDate);

    const initialHistory = [{
      date: issueDate,
      status: (data.type === 'received' ? 'received' : 'in_treasury') as ChequeStatus,
      user: data.username || 'سیستم',
      notes: `ثبت اولیه چک ${data.type === 'received' ? 'دریافتی' : 'پرداختی'}`
    }];

    // V1.4.0: صدور چک اتمیک است — سند دوبل و ثبت چک در یک تراکنش دیتابیس؛
    // در نبود کدینگ، خطای صریح (به‌جای skip بی‌صدای قبلی) تا چک بدون رد دفتری ثبت نشود.
    const inserted = await idempotentTransaction(async (txEngine) => {
      // v9.0.100 (TD-510): حساب بانکی چک فعال و موجود (قفل اشتراکی سطح ۱۰ پیش از درج چک، سطح ۲۰)
      // v10.1.47 (ت۴۰): چک پرداختی فقط از حساب بانکی یا صندوق صادر می‌شود، چون از همان حساب وصول می‌شود
      const chequeBankAccountId = await requireChequeBankAccount(txEngine, data.bankAccountId, { clearing: data.type === 'paid' });
      // v11 phase 3.1 (M5): a cheque is not recorded in a closed fiscal year, with or without its voucher
      await VoucherService.checkFiscalPeriodOpen(issueDate, txEngine);
      if (party.contraAccountId) await requireChoosableContraAccount(txEngine, party.contraAccountId);
      // شناسه طرف حساب در جدول همان نوع (B04-05)
      assertPersonnelPartyId(partyType, data.partyId);
      const partyCurrentName = await resolveTreasuryPartyName(txEngine, partyType, data.partyId);
      // v11 phase 6.1t (M11): each document of the parts is locked after the bank (level 60 after 10), in id order, and
      // checked like a treasury link; the new cheque row has no other holder yet
      if (parts.length > 0) {
        assertAllocatableParty(data.type === 'paid' ? 'payment' : 'receipt', partyType);
        await lockAndCheckAllocationTargets(txEngine, {
          direction: data.type === 'paid' ? 'payment' : 'receipt',
          partyType,
          partyId: data.partyId ?? null,
          partyName: partyCurrentName ?? data.partyName.trim(),
          currency: data.currency || 'IRR',
        }, parts);
      }
      const partyAccountId = await resolveChequePartyAccountId(txEngine, partyType, party.purpose, party.contraAccountId);
      await assertSayadNumberFree(txEngine, data.sayadNumber?.trim() || '');
      // v8.0.19 (TD-271): ابتدا چک ثبت می‌شود تا سند ثبت آن با source_cheque_id به همین چک پیوند بخورد
      const [row] = await txEngine.insert(cheques).values({
        type: data.type,
        chequeNumber: data.chequeNumber.trim(),
        sayadNumber: data.sayadNumber?.trim() || '',
        bankName: data.bankName.trim(),
        branch: data.branch?.trim() || '',
        issueDate,
        dueDate,
        amount: money(amount),
        currency: data.currency || 'IRR',
        partyType,
        partyId: data.partyId || null,
        partyName: data.partyName.trim(),
        purpose: party.purpose,
        partyAccountId,
        status: (data.type === 'received' ? 'received' : 'in_treasury'),
        drawerName: data.drawerName?.trim() || '',
        payeeName: data.payeeName?.trim() || '',
        bankAccountId: chequeBankAccountId,
        voucherId: null,
        description: data.description?.trim() || '',
        statusHistory: initialHistory,
        attachments: [],
        createdById: data.userId || null,
      }).returning();

      if (data.createVoucher !== false) {
        // V1.7.0: کدینگ از مپینگ قابل‌تنظیم (تنظیمات حسابداری) — نه هاردکد
        const chequeReceivableAcc = await AccountMappingService.getChequeReceivableAccount(txEngine);
        const chequePayableAcc = await AccountMappingService.getChequePayableAccount(txEngine);
        // v9.0.84 (TD-497): ردیف طرف حساب از سرفصل و نوع خود چک (نه همیشه مشتری یا تأمین‌کننده)
        requireChequePartyAccount(partyAccountId, data.partyName);
        const posting = await chequePartyPosting(txEngine, row);
        if (!posting) throw new ValidationError('سرفصل طرف حساب چک یافت نشد');
        let voucherId: number;

        if (data.type === 'received') {
          if (!chequeReceivableAcc) {
            throw new ValidationError('کدینگ لازم برای ثبت چک دریافتی یافت نشد (حساب 1101 اسناد دریافتنی). ابتدا کدینگ حسابداری را تکمیل کنید.');
          }
          const v = await VoucherService.createJournalVoucher({
            date: issueDate,
            voucherType: 'treasury',
            description: `دریافت چک شماره ${data.chequeNumber} از ${data.partyName} (سررسید: ${dueJalali})`,
            referenceModule: 'cheque',
            referenceNumber: data.chequeNumber,
            sourceChequeId: row.id,
            currency: data.currency || 'IRR',
            userId: data.userId,
            username: data.username,
            items: [
              {
                accountId: chequeReceivableAcc.id,
                detailedType: 'other',
                detailedName: `چک صیادی ${data.sayadNumber || data.chequeNumber}`,
                debit: amount,
                credit: 0,
                currency: data.currency || 'IRR',
                description: `اسناد دریافتنی نزد صندوق بابت چک ${data.chequeNumber}`
              },
              {
                ...posting,
                debit: 0,
                credit: amount,
                currency: data.currency || 'IRR',
                description: `بستانکاری ${data.partyName} بابت چک دریافتی شماره ${data.chequeNumber}`
              }
            ]
          }, txEngine);
          voucherId = v.id;
        } else {
          if (!chequePayableAcc) {
            throw new ValidationError('کدینگ لازم برای ثبت چک پرداختی یافت نشد (حساب 3101 اسناد پرداختنی). ابتدا کدینگ حسابداری را تکمیل کنید.');
          }
          const v = await VoucherService.createJournalVoucher({
            date: issueDate,
            voucherType: 'treasury',
            description: `صدور چک شماره ${data.chequeNumber} در وجه ${data.partyName} (سررسید: ${dueJalali})`,
            referenceModule: 'cheque',
            referenceNumber: data.chequeNumber,
            sourceChequeId: row.id,
            currency: data.currency || 'IRR',
            userId: data.userId,
            username: data.username,
            items: [
              {
                ...posting,
                debit: amount,
                credit: 0,
                currency: data.currency || 'IRR',
                description: `بدهکار شدن ${data.partyName} بابت پرداخت با چک شماره ${data.chequeNumber}`
              },
              {
                accountId: chequePayableAcc.id,
                detailedType: 'other',
                detailedName: `چک صادره ${data.sayadNumber || data.chequeNumber}`,
                debit: 0,
                credit: amount,
                currency: data.currency || 'IRR',
                description: `اسناد پرداختنی تجاری بابت صدور چک ${data.chequeNumber}`
              }
            ]
          }, txEngine);
          voucherId = v.id;
        }
        await txEngine.update(cheques).set({ voucherId }).where(eq(cheques.id, row.id));
        row.voucherId = voucherId;
      }

      await insertAllocations(txEngine, { chequeId: row.id }, parts, data.userId);
      // v7.0.56 (audit P2-9): فایل پیوست‌ها روی دیسک؛ ستون attachments فقط فراداده
      row.attachments = await AttachmentStorageService.attachToNewRecord(txEngine, 'cheque', row.id, data.attachments, data.username);
      const created = {
        ...row,
        amount: row.amount.toNumber(), // قرارداد API: مبلغ عدد (P2-6)
        type: row.type as Cheque['type'],
        status: row.status as Cheque['status'],
        partyType: (row.partyType || 'customer') as Cheque['partyType'],
        statusHistory: initialHistory,
      } as Cheque;
      await auditChequeCreated(txEngine, data.audit, created, { ...created, ...(parts.length > 0 ? { allocations: parts } : {}) });
      return created;
    });

    return inserted;
  }

  static async updateChequeStatus(id: number, data: {
    status: ChequeStatus;
    actionDate?: string;
    bankAccountId?: number | null;
    transfereePartyId?: number;
    notes?: string;
    description?: string;
    userId?: number;
    username?: string;
    /** v9.0.104 (TD-512): ممیزی درون همین تراکنش */
    audit?: ChequeAuditActor;
  }): Promise<Cheque> {
    return await idempotentTransaction(async (txEngine) => {
      // 1. Pre-read cheque to check target bank account if status is passed
      let targetBankId = data.bankAccountId;
      let chequeCurrency = 'IRR';
      if (data.status === 'passed') {
        const [preCheck] = await txEngine.select({
          bankAccountId: cheques.bankAccountId, currency: cheques.currency, type: cheques.type, storedBankType: bankAccounts.type,
        }).from(cheques).leftJoin(bankAccounts, eq(bankAccounts.id, cheques.bankAccountId)).where(eq(cheques.id, id));
        chequeCurrency = preCheck?.currency || 'IRR';
        // v10.1.47: چک پرداختی فقط از حسابی وصول می‌شود که از آن صادر شده؛ پیش‌تر حساب فرستاده‌شده برنده بود و سند وصول
        // حساب بانکی دیگری را بستانکار می‌کرد. حساب دیگر 422 `CHEQUE_PAID_BANK_FIXED` است. چک پرداختی قدیمی که از کارتخوان یا
        // تنخواه‌گردان صادر شده (پیش از این نسخه پذیرفته می‌شد) حساب وصول خود را از حساب‌های بانکی و صندوق می‌گیرد، تا گیر نکند.
        if (preCheck?.type === 'paid' && preCheck.bankAccountId && isChequeClearingAccountType(preCheck.storedBankType)) {
          if (targetBankId && Number(targetBankId) !== preCheck.bankAccountId) {
            throw new ValidationError(
              'چک پرداختی فقط از حساب بانکی صادرکننده‌اش وصول می‌شود؛ حساب دیگری انتخاب نکنید.',
              { bankAccountId: targetBankId, issuingBankAccountId: preCheck.bankAccountId },
              'CHEQUE_PAID_BANK_FIXED',
            );
          }
          targetBankId = preCheck.bankAccountId;
        } else if (!targetBankId) {
          targetBankId = preCheck?.bankAccountId ?? null;
        }
      }

      let bankRecord: typeof bankAccounts.$inferSelect | null = null;
      let nextBankId: number | null = null;
      let existing: typeof cheques.$inferSelect | null = null;

      if (data.status === 'passed') {
        if (!targetBankId) throw new ValidationError('برای وصول چک، تعیین حساب بانکی واریز یا برداشت الزامی است');

        // Strictly respect Lock Hierarchy: BankAccounts (Level 10) -> Cheques (Level 20)
        const resources: LockableResource[] = [
          { name: 'bankAccount', hierarchyLevel: LockHierarchyLevel.BANK_ACCOUNTS },
          { name: 'cheque', hierarchyLevel: LockHierarchyLevel.CHEQUES },
        ];
        validateLockOrder(resources);

        // 1. Lock bank account (level 10) FIRST
        const [bank] = await txEngine.select().from(bankAccounts).where(and(eq(bankAccounts.id, targetBankId), eq(bankAccounts.isDeleted, 0))).for('update');
        if (!bank) throw new NotFoundError('حساب بانکی یافت نشد');
        assertChequeClearingAccountType(bank); // v10.1.47 (ت۴۰): فقط حساب بانکی یا صندوق

        // V1.4.0: گارد هم‌ارزی ارز — چک با ارز متفاوت از حساب بانکی قابل وصول نیست؛ 10.3 بستهٔ ۴: بی‌توجه به بزرگی و کوچکی
        // حروف کد ذخیره‌شده («irr» حساب پیش از v9.0.99)، مانند `assertBankCurrency`
        if (bank.currency && chequeCurrency && !sameTreasuryCurrency(bank.currency, chequeCurrency)) {
          throw new ValidationError(`ارز چک (${chequeCurrency}) با ارز حساب بانکی «${bank.title}» (${bank.currency}) هم‌خوانی ندارد`);
        }
        // v8.0.25 (TD-277): وصول به حساب بانکی بدون سرفصل معین پذیرفته نمی‌شود (مانند تراکنش خزانه). پیش‌تر وضعیت چک
        // «وصول‌شده» می‌شد ولی سندی صادر نمی‌شد و اسناد دریافتنی/پرداختنی آن چک هرگز بسته نمی‌شد.
        if (!bank.accountId) {
          throw new ValidationError(`حساب معین مرتبط در چارت حساب‌ها برای حساب بانکی «${bank.title}» تعریف نشده است؛ وصول چک به این حساب ممکن نیست`);
        }

        // 2. Lock cheque (level 20) SECOND — v8.0.69 (TD-322): چک حذف‌شده «یافت نشد» است؛ پیش‌تر وصول آن پذیرفته و مانده بانک زیاد می‌شد
        const [chq] = await txEngine.select().from(cheques).where(and(eq(cheques.id, id), eq(cheques.isDeleted, 0))).for('update');
        if (!chq) throw new NotFoundError('چک مورد نظر یافت نشد');
        existing = chq;
        bankRecord = bank;
      } else {
        // v10.0.196 (TD-1217): حساب بانکی تازه پیش از چک قفل می‌شود (همان ترتیب «وصول»: بانک ← چک). پیش‌تر چک اول قفل می‌شد و
        // نوشتن حساب بانکی قفل کلید خارجی بانک را می‌خواست، در حالی که «وصول» هم‌زمان بانک را گرفته و منتظر چک بود: بن‌بست.
        // v10.1.47 (OBS-R1-70): فقط ارسال به وصول حساب بانکی چک را عوض می‌کند؛ در گام‌های دیگر حساب فرستاده‌شده نادیده است
        nextBankId = chequeStepTakesBankAccount(data.status) && Number(data.bankAccountId) > 0
          ? await requireChequeBankAccount(txEngine, data.bankAccountId, { clearing: true })
          : null;
        validateLockOrder([
          ...(nextBankId ? [{ name: 'bankAccount', hierarchyLevel: LockHierarchyLevel.BANK_ACCOUNTS }] : []),
          { name: 'cheque', hierarchyLevel: LockHierarchyLevel.CHEQUES },
        ]);
        const [chq] = await txEngine.select().from(cheques).where(and(eq(cheques.id, id), eq(cheques.isDeleted, 0))).for('update'); // v8.0.69 (TD-322)
        if (!chq) throw new NotFoundError('چک مورد نظر یافت نشد');
        existing = chq;
      }

      // V1.4.0: ماشین وضعیت — انتقال مجاز + جلوگیری از تکرار (دوبار وصول = دوبار مانده و سند)
      assertChequeTransition(String(existing.status), data.status, existing.type);
      const vouchersBefore = new Set(await activeChequeVoucherIds(txEngine, id));

      if (data.status === 'spent' && existing.type !== 'received') {
        throw new ValidationError('تنها چک‌های دریافتی از مشتریان قابل واگذاری و خرج کردن به غیر هستند');
      }
      // v9.0.85 (TD-498، B04-02، تصمیم مالک محصول ت۳ الف): خرج چک بدهی ما به یک تأمین‌کننده مشخص را کم می‌کند، پس
      // شناسه تأمین‌کننده الزامی است و نام او از جدول طرف حساب خوانده می‌شود. پیش‌تر رابط فقط نام می‌فرستاد و سند «بدهکار
      // پرداختنی تجاری» با تفصیلی «سایر» و بی شناسه صادر می‌شد که به کارت حساب تأمین‌کننده نمی‌رسید.
      let transfereeName: string | null = null;
      if (data.status === 'spent') {
        if (!data.transfereePartyId) {
          throw new ValidationError('برای خرج چک، تأمین‌کننده‌ای را که چک به او واگذار می‌شود انتخاب کنید.', undefined, 'CHEQUE_TRANSFEREE_REQUIRED');
        }
        transfereeName = await resolveTreasuryPartyName(txEngine, 'supplier', data.transfereePartyId);
      }

      const history = Array.isArray(existing.statusHistory) ? [...existing.statusHistory] : [];
      // v9.0.98 (TD-506 / TD-669، B04-10 / B16-05، ت۶ الف): تاریخ اقدام سند همه گام‌های چک است؛ خالی ← امروز کسب‌وکار،
      // روز ناموجود یا پس از امروز ← 422. پیش‌تر `normalizeDateToIso` روز ناموجود را جابه‌جا و تاریخ آینده را بی‌سقف می‌پذیرفت.
      const voucherIsoDate = await resolveTreasuryWriteDate(data.actionDate, 'تاریخ اقدام چک');
      // v11 phase 3.1 (M5): no cheque step is dated in a closed fiscal year, whether the step issues a voucher or not
      await VoucherService.checkFiscalPeriodOpen(voucherIsoDate, txEngine);
      assertChequeStepAfterPrevious(voucherIsoDate, existing.issueDate, existing.statusHistory, await businessTodayIsoDate());

      // V1.7.0: کدینگ از مپینگ قابل‌تنظیم
      await ChartOfAccountsService.getAllAccounts(txEngine);
      const amount = money(existing.amount);

      if (data.status === 'passed' && bankRecord) {
        const bank = bankRecord;
        // V1.4.0: ریاضی مالی با fin() — حذف خطای float
        const curBal = fin(bank.currentBalance);
        const newBal = existing.type === 'received'
          ? curBal.add(amount)
          : curBal.subtract(amount);
        if (newBal.lessThan(0)) {
          throw new ValidationError(`مانده حساب «${bank.title}» برای پرداخت کافی نیست (مانده: ${newBal.toDisplayString()})`);
        }
        await txEngine.update(bankAccounts).set({ currentBalance: money(newBal) }).where(eq(bankAccounts.id, bank.id));

        if (existing.type === 'received' && bank.accountId) {
          // P2-01: اگر چک مستقیماً از وضعیت نزد صندوق (received/in_treasury/in_safe) وصول شده باشد،
          // سرفصل اسناد دریافتنی نزد صندوق (۱۱۰۱) بستانکار می‌شود؛ و اگر در جریان وصول بوده (in_collection)، سرفصل ۱۱۰۲.
          const isDirectFromTreasury = existing.status === 'received' || existing.status === 'in_treasury' || existing.status === 'in_safe';
          const creditAcc = isDirectFromTreasury
            ? ((await AccountMappingService.getChequeReceivableAccount(txEngine)) || (await AccountMappingService.getChequeInCollectionAccount(txEngine)))
            : ((await AccountMappingService.getChequeInCollectionAccount(txEngine)) || (await AccountMappingService.getChequeReceivableAccount(txEngine)));

          if (requireChequeAccounts(existing.chequeNumber, 'وصول', creditAcc) && creditAcc) {
            await VoucherService.createJournalVoucher({
              date: voucherIsoDate,
              voucherType: 'treasury',
              description: `وصول چک شماره ${existing.chequeNumber} از ${existing.partyName} و واریز به ${bank.title}`,
              referenceModule: 'cheque',
              referenceNumber: existing.chequeNumber,
              sourceChequeId: existing.id,
              currency: existing.currency || 'IRR',
              userId: data.userId,
              username: data.username,
              items: [
                {
                  accountId: bank.accountId,
                  detailedType: 'bank_account',
                  detailedId: bank.id,
                  detailedName: bank.title,
                  debit: amount,
                  credit: 0,
                  description: `واریز به بانک بابت وصول چک ${existing.chequeNumber}`
                },
                {
                  accountId: creditAcc.id,
                  detailedType: 'other',
                  detailedName: `چک ${existing.chequeNumber}`,
                  debit: 0,
                  credit: amount,
                  description: isDirectFromTreasury
                    ? `بستانکاری اسناد دریافتنی نزد صندوق بابت وصول مستقیم چک ${existing.chequeNumber}`
                    : `بستانکاری اسناد در جریان وصول بابت پاس شدن چک ${existing.chequeNumber}`
                }
              ]
            }, txEngine);
          }
        } else if (existing.type === 'paid' && bank.accountId) {
          const payableChequeAcc = await AccountMappingService.getChequePayableAccount(txEngine);
          if (requireChequeAccounts(existing.chequeNumber, 'پاس شدن', payableChequeAcc) && payableChequeAcc) {
            await VoucherService.createJournalVoucher({
              date: voucherIsoDate,
              voucherType: 'treasury',
              description: `پاس شدن چک پرداختی شماره ${existing.chequeNumber} در وجه ${existing.partyName} از حساب ${bank.title}`,
              referenceModule: 'cheque',
              referenceNumber: existing.chequeNumber,
              sourceChequeId: existing.id,
              currency: existing.currency || 'IRR',
              userId: data.userId,
              username: data.username,
              items: [
                {
                  accountId: payableChequeAcc.id,
                  detailedType: 'other',
                  detailedName: `چک ${existing.chequeNumber}`,
                  debit: amount,
                  credit: 0,
                  description: `بدهکار شدن اسناد پرداختنی بابت پاس شدن چک ${existing.chequeNumber}`
                },
                {
                  accountId: bank.accountId,
                  detailedType: 'bank_account',
                  detailedId: bank.id,
                  detailedName: bank.title,
                  debit: 0,
                  credit: amount,
                  description: `برداشت از حساب بانکی بابت پاس شدن چک ${existing.chequeNumber}`
                }
              ]
            }, txEngine);
          }
        }
      } else if (data.status === 'in_collection' && existing.type === 'received') {
        const inTreasuryAcc = await AccountMappingService.getChequeReceivableAccount(txEngine);
        const inCollectionAcc = await AccountMappingService.getChequeInCollectionAccount(txEngine);
        if (requireChequeAccounts(existing.chequeNumber, 'ارسال به وصول', inTreasuryAcc, inCollectionAcc) && inTreasuryAcc && inCollectionAcc) {
          await VoucherService.createJournalVoucher({
            date: voucherIsoDate,
            voucherType: 'treasury',
            description: `ارسال چک شماره ${existing.chequeNumber} به بانک جهت وصول (در جریان وصول)`,
            referenceModule: 'cheque',
            referenceNumber: existing.chequeNumber,
            sourceChequeId: existing.id,
            currency: existing.currency || 'IRR',
            userId: data.userId,
            username: data.username,
            items: [
              {
                accountId: inCollectionAcc.id,
                detailedType: 'other',
                detailedName: `چک ${existing.chequeNumber}`,
                debit: amount,
                credit: 0,
                description: `اسناد در جریان وصول بابت چک ${existing.chequeNumber}`
              },
              {
                accountId: inTreasuryAcc.id,
                detailedType: 'other',
                detailedName: `چک ${existing.chequeNumber}`,
                debit: 0,
                credit: amount,
                description: `خروج از اسناد نزد صندوق بابت ارسال به وصول چک ${existing.chequeNumber}`
              }
            ]
          }, txEngine);
        }
      } else if (data.status === 'bounced') {
        // v9.0.84 (TD-497، ت۲ الف): برگشت همان طرف حساب و نوع ثبت چک را می‌گیرد (چک پیشین: قاعده پیشین)
        const posting = await chequePartyPosting(txEngine, existing);
        const protestAcc = await AccountMappingService.getChequeProtestAccount(txEngine);
        const bouncedAccId = protestAcc?.id ?? posting?.accountId ?? null;
        // P2-01: اگر چک مستقیماً از نزد صندوق واخواست شده باشد، سرفصل اسناد نزد صندوق (۱۱۰۱) بستانکار می‌شود؛ و اگر در جریان وصول بوده، ۱۱۰۲
        const isDirectFromTreasury = existing.status === 'received' || existing.status === 'in_treasury' || existing.status === 'in_safe';
        const creditAcc = isDirectFromTreasury
          ? ((await AccountMappingService.getChequeReceivableAccount(txEngine)) || (await AccountMappingService.getChequeInCollectionAccount(txEngine)))
          : ((await AccountMappingService.getChequeInCollectionAccount(txEngine)) || (await AccountMappingService.getChequeReceivableAccount(txEngine)));

        if (existing.type === 'received' && requireChequeAccounts(existing.chequeNumber, 'برگشت', bouncedAccId, posting, creditAcc) && bouncedAccId && posting && creditAcc) {
          await VoucherService.createJournalVoucher({
            date: voucherIsoDate,
            voucherType: 'adjustment',
            description: `واخواست و برگشت چک شماره ${existing.chequeNumber} از ${existing.partyName}`,
            referenceModule: 'cheque',
            referenceNumber: existing.chequeNumber,
            sourceChequeId: existing.id,
            currency: existing.currency || 'IRR',
            userId: data.userId,
            username: data.username,
            items: [
              {
                accountId: bouncedAccId,
                detailedType: posting.detailedType,
                detailedId: posting.detailedId,
                detailedName: posting.detailedName,
                debit: amount,
                credit: 0,
                description: `برگشت چک ${existing.chequeNumber}`
              },
              {
                accountId: creditAcc.id,
                detailedType: 'other',
                detailedName: `چک ${existing.chequeNumber}`,
                debit: 0,
                credit: amount,
                description: isDirectFromTreasury
                  ? `کسر از اسناد دریافتنی نزد صندوق بابت برگشت مستقیم چک ${existing.chequeNumber}`
                  : `کسر از اسناد در جریان وصول بابت برگشت چک ${existing.chequeNumber}`
              }
            ]
          }, txEngine);
        } else if (existing.type === 'paid') {
          // v8.0.21 (TD-272): برگشت چک پرداختی — بدهی ما به تأمین‌کننده برمی‌گردد: بدهکار اسناد پرداختنی، بستانکار
          // حساب تأمین‌کننده. پیش‌تر سندی صادر نمی‌شد؛ ۳۱۰۱ بستانکار می‌ماند و تأمین‌کننده پرداخت‌شده دیده می‌شد.
          const chequePayableAcc = await AccountMappingService.getChequePayableAccount(txEngine);
          if (!chequePayableAcc || !posting) {
            throw new ValidationError('کدینگ لازم برای ثبت برگشت چک پرداختی یافت نشد (اسناد پرداختنی و حساب‌های پرداختنی تجاری).');
          }
          await VoucherService.createJournalVoucher({
            date: voucherIsoDate,
            voucherType: 'adjustment',
            description: `برگشت چک پرداختی شماره ${existing.chequeNumber} در وجه ${existing.partyName}`,
            referenceModule: 'cheque',
            referenceNumber: existing.chequeNumber,
            sourceChequeId: existing.id,
            currency: existing.currency || 'IRR',
            userId: data.userId,
            username: data.username,
            items: [
              {
                accountId: chequePayableAcc.id,
                detailedType: 'other',
                detailedName: `چک ${existing.chequeNumber}`,
                debit: amount,
                credit: 0,
                description: `بستن اسناد پرداختنی بابت برگشت چک ${existing.chequeNumber}`
              },
              {
                ...posting,
                debit: 0,
                credit: amount,
                description: `بازگشت بدهی به ${existing.partyName} بابت برگشت چک ${existing.chequeNumber}`
              }
            ]
          }, txEngine);
        }
      } else if (data.status === 'returned' && existing.type === 'received') {
        // v8.0.22 (TD-273، تصمیم مالک محصول — گزینه الف): عودت چک برگشتی به صادرکننده، مطالبه را از اسناد واخواستی به
        // حساب جاری مشتری برمی‌گرداند (بدهکار مشتری، بستانکار اسناد واخواستی) تا دریافت بعدی از مشتری درست تسویه شود.
        // پیش‌تر سندی صادر نمی‌شد و مطالبه برای همیشه در اسناد واخواستی می‌ماند. اگر برگشت به خود حساب مشتری ثبت شده
        // باشد (نبود حساب اسناد واخواستی در کدینگ) سندی لازم نیست.
        // v9.0.84 (TD-497): مطالبه به حساب همان طرف حساب و نوع ثبت چک برمی‌گردد (چک پیشین: حساب مشتری)
        const protestAcc = await AccountMappingService.getChequeProtestAccount(txEngine);
        const posting = await chequePartyPosting(txEngine, existing);
        if (protestAcc && posting && protestAcc.id !== posting.accountId) {
          await VoucherService.createJournalVoucher({
            date: voucherIsoDate,
            voucherType: 'adjustment',
            description: `عودت چک برگشتی شماره ${existing.chequeNumber} به ${existing.partyName} و انتقال مطالبه به حساب طرف حساب`,
            referenceModule: 'cheque',
            referenceNumber: existing.chequeNumber,
            sourceChequeId: existing.id,
            currency: existing.currency || 'IRR',
            userId: data.userId,
            username: data.username,
            items: [
              {
                ...posting,
                debit: amount,
                credit: 0,
                description: `مطالبه چک برگشتی ${existing.chequeNumber} به حساب جاری ${existing.partyName}`
              },
              {
                accountId: protestAcc.id,
                detailedType: posting.detailedType,
                detailedId: posting.detailedId,
                detailedName: posting.detailedName,
                debit: 0,
                credit: amount,
                description: `بستن اسناد واخواستی بابت عودت چک ${existing.chequeNumber}`
              }
            ]
          }, txEngine);
        }
      } else if (data.status === 'spent' && existing.type === 'received') {
        const tradePayablesAcc = await AccountMappingService.getTradePayablesAccount(txEngine);
        const inTreasuryAcc = (await AccountMappingService.getChequeReceivableAccount(txEngine))
          || (await AccountMappingService.getChequeInCollectionAccount(txEngine));

        if (requireChequeAccounts(existing.chequeNumber, 'خرج', tradePayablesAcc, inTreasuryAcc) && tradePayablesAcc && inTreasuryAcc) {
          const transferee = transfereeName || 'طرف حساب واگذاری';
          await VoucherService.createJournalVoucher({
            date: voucherIsoDate,
            voucherType: 'treasury',
            description: `واگذاری و خرج چک شماره ${existing.chequeNumber} از ${existing.partyName} به ${transferee}`,
            referenceModule: 'cheque',
            referenceNumber: existing.chequeNumber,
            sourceChequeId: existing.id,
            currency: existing.currency || 'IRR',
            userId: data.userId,
            username: data.username,
            items: [
              {
                accountId: tradePayablesAcc.id,
                detailedType: 'supplier',
                detailedId: data.transfereePartyId,
                detailedName: transferee,
                debit: amount,
                credit: 0,
                description: `بدهکار شدن حساب پرداختنی بابت واگذاری چک ${existing.chequeNumber} به ${transferee}`
              },
              {
                accountId: inTreasuryAcc.id,
                detailedType: 'other',
                detailedName: `چک ${existing.chequeNumber}`,
                debit: 0,
                credit: amount,
                description: `خروج چک دریافتی ${existing.chequeNumber} از اسناد نزد صندوق بابت واگذاری و خرج چک`
              }
            ]
          }, txEngine);
        }
      }

      const effectiveNotes = data.notes || data.description || (transfereeName ? `واگذاری به ${transfereeName}` : undefined);

      history.push({
        date: voucherIsoDate,
        status: data.status,
        user: data.username || 'سیستم',
        notes: effectiveNotes || `تغییر وضعیت به «${chequeStatusLabel(data.status)}»`
      });

      const [updated] = await txEngine.update(cheques).set({
        status: data.status,
        // v8.0.24 (TD-276): چک وصول‌شده همیشه حساب بانکی وصول را نگه می‌دارد (مانده خزانه حساب با آن شمرده می‌شود)؛
        // پیش‌تر bankAccountId: null در درخواست، حساب پیش‌فرض چک را که وصول به آن انجام شده بود پاک می‌کرد.
        ...(data.status === 'passed' && bankRecord
          ? { bankAccountId: bankRecord.id }
          : data.status === 'in_collection' && data.bankAccountId !== undefined ? { bankAccountId: nextBankId } : {}),
        ...(transfereeName ? { payeeName: transfereeName } : {}),
        statusHistory: history,
      }).where(eq(cheques.id, id)).returning();

      const issuedVoucherIds = (await activeChequeVoucherIds(txEngine, id)).filter(v => !vouchersBefore.has(v));
      await auditChequeStatusChange(txEngine, data.audit, existing, updated, issuedVoucherIds);
      // OBS-R2-13 (ت۴۰ بند ۱۱): قانون‌ها و وب‌هوک‌ها تغییر وضعیت چک را از صف رویداد در همین تراکنش می‌شنوند؛
      // بی مبلغ و نام طرف حساب (۱۰.۳ بستهٔ ۵، ت۴۷ بند ۳)
      await OutboxService.saveToOutbox(txEngine, domainEventBus.createEvent<ChequeEventPayload>(
        DomainEventType.CHEQUE_STATUS_CHANGED, 'Cheque', String(updated.id), {
          chequeId: updated.id,
          chequeNumber: updated.chequeNumber,
          sayadNumber: updated.sayadNumber || '',
          chequeType: updated.type === 'paid' ? 'paid' : 'received',
          previousStatus: existing.status || '',
          newStatus: data.status,
          newStatusLabel: chequeStatusLabel(data.status),
          currency: updated.currency || 'IRR',
          dueDate: updated.dueDate,
          actionDate: voucherIsoDate,
          bankAccountId: updated.bankAccountId ?? null,
          partyType: updated.partyType || 'customer',
          partyId: updated.partyId ?? null,
          voucherIds: issuedVoucherIds,
        },
        { userId: data.userId, userName: data.username },
      ));

      return {
        ...updated,
        amount: updated.amount.toNumber(), // قرارداد API: مبلغ عدد (P2-6)
        type: updated.type as Cheque['type'],
        status: updated.status as Cheque['status'],
        partyType: (updated.partyType || 'customer') as Cheque['partyType'],
        statusHistory: history,
      } as Cheque;
    });
  }

  static async deleteCheque(id: number, user?: { userId?: number; username?: string; audit?: ChequeAuditActor }): Promise<{ success: boolean }> {
    return await idempotentTransaction(async (txEngine) => {
      validateLockOrder([
        { name: 'cheque', hierarchyLevel: LockHierarchyLevel.CHEQUES },
      ]);
      // v8.0.69 (TD-322): حذف دوباره چک حذف‌شده «یافت نشد» است و اسناد آن را دوباره بی‌اثر نمی‌کند
      const [existing] = await txEngine.select().from(cheques).where(and(eq(cheques.id, id), eq(cheques.isDeleted, 0))).for('update');
      if (!existing) throw new NotFoundError('چک مورد نظر یافت نشد');
      if (existing.status === 'passed' || existing.status === 'spent') {
        throw new BusinessLogicError('چک وصول‌شده یا خرج‌شده قابل حذف نیست — اسناد مالی مربوط به آن صادر گردیده است');
      }
      // v11 phase 7.2 (F2): a cheque of a closed year that still settles documents is not deleted, since the delete takes its
      // parts off those documents (`assertSettlementOutsideClosedYears`); a bounced or returned cheque settles nothing
      const lapsed = (LAPSED_CHEQUE_STATUSES as readonly string[]).includes(existing.status ?? '');
      const liveParts = lapsed ? [] : await sourceAllocationViews(txEngine, { kind: 'cheque', id, number: existing.chequeNumber, date: existing.issueDate, status: existing.status ?? '' });
      if (liveParts.length > 0) {
        await assertSettlementOutsideClosedYears(txEngine, { sourceDate: existing.issueDate, action: `حذف چک «${existing.chequeNumber}»` });
      }

      // P2-02 (AUD-ACC): شناسایی و ابطال اتمیک کلیه اسناد چرخه عمر چک (سند اولیه، در جریان وصول، واخواست و...)
      // v8.0.19 (TD-271): اسناد چک با پیوند صریح source_cheque_id (مهاجرت 0047) یافته می‌شوند. پیش‌تر با شماره چک
      // یافته می‌شدند و شماره چک یکتا نیست؛ حذف یک چک اسناد چک دیگری با همان شماره را هم باطل می‌کرد. سند قدیمی
      // بی‌پیوند (پیش از v8.0.19) فقط وقتی سند این چک شمرده می‌شود که هیچ چک دیگری همین شماره را نداشته باشد.
      const chequeNumber = String(existing.chequeNumber).trim();
      const linkedToCheque = or(
        eq(journalVouchers.sourceChequeId, id),
        existing.voucherId ? eq(journalVouchers.id, existing.voucherId) : sql`1 = 0`,
      );
      const legacyByNumber = and(
        isNull(journalVouchers.sourceChequeId),
        eq(journalVouchers.referenceModule, 'cheque'),
        sql`${journalVouchers.referenceNumber} = ${chequeNumber}::text`,
      );
      const [sameNumber] = await txEngine.select({ n: sql<number>`count(*)::int` }).from(cheques)
        .where(and(sql`btrim(${cheques.chequeNumber}) = ${chequeNumber}::text`, ne(cheques.id, id)));
      const numberShared = Number(sameNumber?.n ?? 0) > 0;
      if (numberShared) {
        const ambiguous = await txEngine.select({ voucherNumber: journalVouchers.voucherNumber }).from(journalVouchers)
          .where(and(eq(journalVouchers.isDeleted, 0), legacyByNumber,
            existing.voucherId ? ne(journalVouchers.id, existing.voucherId) : sql`1 = 1`));
        if (ambiguous.length > 0) {
          throw new BusinessLogicError(
            `چک دیگری هم شماره «${chequeNumber}» دارد و ${ambiguous.length} سند حسابداری قدیمی این شماره ` +
            `(${ambiguous.map(v => v.voucherNumber).join('، ')}) به چک مشخصی پیوند ندارد؛ ابطال خودکار ممکن است سند چک دیگری را ` +
            'باطل کند. این اسناد را دستی بررسی و ابطال کنید.'
          );
        }
      }
      const activeChequeVouchers = await txEngine.select({
        id: journalVouchers.id,
        voucherNumber: journalVouchers.voucherNumber,
        status: journalVouchers.status,
      }).from(journalVouchers)
        .where(and(
          eq(journalVouchers.isDeleted, 0),
          numberShared ? linkedToCheque : or(linkedToCheque, legacyByNumber),
        ))
        .for('update');

      // v9.0.69 (TD-502، تصمیم مالک محصول ت۹ الف): سند قطعی باطل نمی‌شود، پس چکی که سند قطعیِ برگشت‌نخورده دارد حذف
      // نمی‌شود. پیش‌تر این سند بی‌صدا کنار می‌رفت و چک حذف می‌شد؛ سند در دفتر می‌ماند و هیچ چکی آن را توضیح نمی‌داد.
      const permanentStanding: string[] = [];
      for (const v of activeChequeVouchers) {
        if (v.status !== 'permanent') continue;
        const [reversal] = await txEngine.select({ id: journalVouchers.id }).from(journalVouchers)
          .where(and(eq(journalVouchers.referenceId, v.id), eq(journalVouchers.referenceNumber, `REV-V${v.voucherNumber}`), ne(journalVouchers.status, 'draft'), eq(journalVouchers.isDeleted, 0)));
        if (!reversal) permanentStanding.push(String(v.voucherNumber));
      }
      if (permanentStanding.length > 0) {
        throw new ConflictError(
          `چک شماره «${existing.chequeNumber}» سند قطعی ${permanentStanding.join('، ')} دارد و سند قطعی باطل نمی‌شود؛ ` +
          'این چک حذف نمی‌شود. برای جبران، سند اصلاحی دستی ثبت کنید.'
        );
      }

      const reversedVoucherIds = new Set<number>();
      const voidedVouchers = { deletedVoucherIds: [] as number[], reversedVoucherIds: [] as number[], reversalVoucherIds: [] as number[] };
      for (const v of activeChequeVouchers) {
        if (!reversedVoucherIds.has(v.id) && v.status !== 'permanent') {
          const expectedRevRef = `REV-V${v.voucherNumber}`;
          const [hasReversal] = await txEngine.select({ id: journalVouchers.id })
            .from(journalVouchers)
            .where(and(
              eq(journalVouchers.referenceId, v.id),
              eq(journalVouchers.referenceNumber, expectedRevRef),
              ne(journalVouchers.status, 'draft'), // v12: a draft reversal has not taken the voucher out of the books yet
              eq(journalVouchers.isDeleted, 0)
            ));

          if (!hasReversal) {
            // v8.0.2 (TD-251، تصمیم مالک محصول): سند پیش‌نویس چک حذف نرم می‌شود و سند معکوس نمی‌گیرد
            const voided = await VoucherService.voidSourceVoucher({
              voucherId: v.id,
              reason: `ابطال چک شماره ${existing.chequeNumber} (حذف رکورد و ابطال چرخه عمر)`,
              userId: user?.userId,
              username: user?.username,
              externalTx: txEngine,
            });
            reversedVoucherIds.add(v.id);
            if (voided.action === 'deleted') voidedVouchers.deletedVoucherIds.push(v.id);
            else voidedVouchers.reversedVoucherIds.push(v.id);
            if (voided.reversalVoucherId) voidedVouchers.reversalVoucherIds.push(voided.reversalVoucherId);
          }
        }
      }

      await txEngine.update(cheques).set({ isDeleted: 1 }).where(eq(cheques.id, id));
      await auditChequeDelete(txEngine, user?.audit, existing, voidedVouchers);
      return { success: true };
    });
  }
}
