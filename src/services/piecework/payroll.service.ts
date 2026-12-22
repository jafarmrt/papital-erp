import { eq, and, sql, inArray, asc } from 'drizzle-orm';
import { assertAdvanceDeductionWithinBalance, assertRunningDeductionWithinDebt } from './payrollRunningAccount.js';
import { type DbExecutor } from '../../db/drizzle.js';
import { pieceworkLogs, pieceworkPayrolls, personnel, journalVouchers } from '../../db/schema.js';
import { AppError, NotFoundError, BadRequestError, ConflictError, ValidationError, PrivateRefusalError } from '../../errors/customErrors.js';
import { isoToJalaliDate, toStorageDate } from '../../utils.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { VoucherService } from '../accounting/voucher.service.js';
import { VoucherSyncService } from '../accounting/voucherSync.service.js';
import { computeFixedSalaryShares, describeFixedSalaryShares, priorFixedGrantsOf, type FixedSalaryMonthShare } from '../../lib/payroll/fixedSalaryProration.js';
import { fixedSalaryPeriodEnd, fixedSalaryPeriodStart, payrollPrepaymentError, serviceEndOf, serviceStartOf } from '../../lib/payroll/payrollPeriod.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { isLegacyPayrollVoucher, payrollVouchersWhere } from '../accounting/payrollVoucherLink.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { workLogFreeOfLivePayroll } from './workLogPayrollLink.js';
import { auditPayrollDeleted, auditPayrollIssued, auditPayrollUpdated } from './pieceworkAudit.js';
import { payrollStatusLabel } from '../../lib/payroll/payrollStatusLabels.js';
import { assertPayrollDuty, assertPayrollVersion } from './payrollDuties.js';
import { onPayslipApproved, onPayslipDeleted } from './payrollEvents.js';
import { resolvePayrollStatutory, statutoryAuditInfo, statutoryPayrollColumns, type StatutoryEntryInput } from './payrollStatutory.js';
import { isEidiCovered } from '../../lib/payroll/eidi.js';
import { assertEidiShareNotSettled, lockPayrollPersonnel, payslipEidiColumns, resolvePayslipEidiShare } from './payrollEidi.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';

/**
 * چرخه عمر فیش حقوقی پرکیسی: صدور، تغییر وضعیت، همگام‌سازی سند و ابطال.
 * 10.3 package 6 (TD-1386, decision t5 A): a refusal is a thrown AppError with the same HTTP status and Persian message
 * the route answered before, never a returned `{ status, error }`. A returned refusal committed the transaction it was
 * found in (the locks and any write before it), and every caller had to remember to look at it.
 */

/**
 * A refusal of the payslip request that names the personnel or an amount, answered 400 like the route's
 * `{ status: 400, error }` before (TD-1386); its text never reaches the error log (`PrivateRefusalError`, review of #380).
 * A refusal naming neither is a plain `AppError` with the same status, so the log keeps its text.
 */
const payrollRefusal = (message: string, code: string) => new PrivateRefusalError(message, 400, code);

type AmountInput = number | string;

/**
 * v8.0.28 (TD-281): تنها وضعیت‌هایی که دستی روی فیش تنظیم می‌شوند. «پرداخت‌شده» و «نیمه‌پرداخت» فقط از «ثبت پرداخت» و
 * ابطال فقط از «حذف فیش» است. پیش‌تر هر رشته‌ای پذیرفته می‌شد: «pending» کارکردهای فیش را دوباره در فیش بعدی می‌شمرد و
 * برگرداندن فیش پرداخت‌شده به «approved» ابطال آن را با پرداخت باقی‌مانده ممکن می‌کرد.
 */
const MANUAL_PAYROLL_STATUSES = new Set(['draft', 'approved']);

export interface GeneratePayrollInput extends StatutoryEntryInput {
  personnelId: AmountInput;
  startDate: string;
  endDate: string;
  title?: string;
  bonuses?: AmountInput;
  totalBonuses?: AmountInput;
  deductions?: AmountInput;
  totalDeductions?: AmountInput;
  /** شرح «سایر کسورات»؛ با کسورات بالای صفر الزامی (TD-861) */
  deductionsDescription?: string;
  advanceDeduction?: AmountInput;
  /** v12 colleague sales part B: «کسر از حساب جاری همکار», at most what the colleague owes on 3208 */
  runningAccountDeduction?: AmountInput;
  notes?: string;
  /** فیش پیش‌پرداخت: دوره‌ای که پایانش پس از امروز است، فقط حقوق ثابت، با دلیل الزامی (TD-1085) */
  isPrepayment?: boolean;
  prepaymentReason?: string;
  userId?: number;
  username: string;
  /** درخواست Express برای IP ردیف ممیزی (TD-810) */
  req?: unknown;
}

export interface UpdatePayrollStatusInput {
  status?: string;
  notes?: string;
  /** v11: the net the approver saw; an approval of a payslip whose net is now another is refused */
  expectedNetPayable?: number | string;
  /** v12 (migration 0056): the version of the payslip the user saw, required by the route; a stale one is 409 `OCC_CONFLICT` */
  version?: number;
  userId?: number;
  username: string;
  req?: unknown;
}

export class PieceworkPayrollService {
  /** صدور فیش حقوقی جدید برای یک پرسنل در بازه تاریخ. */
  static async generatePayroll(input: GeneratePayrollInput) {
    const { personnelId, startDate, endDate, title, bonuses, totalBonuses, deductions, totalDeductions, deductionsDescription, advanceDeduction: reqAdvanceDeduction, notes } = input;
    const currentUserId = input.userId;
    const currentUsername = input.username;

    const pId = Number(personnelId);
    // v7.0.134 (TD-232): بازه فیش میلادی ISO ذخیره و مقایسه می‌شود؛ ورودی شمسی تبدیل و نامعتبر 422
    const sDate = requireStorageDate(startDate, 'تاریخ شروع دوره فیش');
    const eDate = requireStorageDate(endDate, 'تاریخ پایان دوره فیش');
    if (!sDate || !eDate || sDate > eDate) {
      throw new BadRequestError('بازه فیش معتبر نیست: تاریخ شروع و پایان الزامی است و شروع نباید بعد از پایان باشد');
    }
    // v9.0.268 (TD-808، تصمیم ت۴ الف): فیش دوره‌ای که هنوز تمام نشده صادر نمی‌شود. پیش‌تر فیش آذر در مهر صادر و تأیید شد و
    // حقوق ثابت ماه‌های آینده پیشاپیش هزینه و بدهی شد.
    // v10.0.199 (TD-1085، طرح حقوق §۳.۴): دوره آینده فقط با «فیش پیش‌پرداخت» و دلیل الزامی پذیرفته می‌شود
    const isPrepayment = input.isPrepayment === true;
    const prepaymentReason = isPrepayment ? String(input.prepaymentReason ?? '').trim() : '';
    const periodRefusal = payrollPrepaymentError(eDate, await businessTodayIsoDate(), { isPrepayment, prepaymentReason });
    if (periodRefusal) throw new ValidationError(periodRefusal.message, undefined, periodRefusal.code);

    const totBonusesFin = fin(bonuses !== undefined ? bonuses : (totalBonuses !== undefined ? totalBonuses : 0));
    const totDeductionsFin = fin(deductions !== undefined ? deductions : (totalDeductions !== undefined ? totalDeductions : 0));
    // v8.0.108 (TD-385): با fin (ارقام فارسی نرمال می‌شوند)؛ پیش‌تر Number('۵۰۰') NaN و کسر مساعده نادیده گرفته می‌شد
    const advanceDeductionFin = fin(reqAdvanceDeduction ?? 0);
    const runningDeductionFin = fin(input.runningAccountDeduction ?? 0);
    // v9.0.266 (TD-804، تصمیم ت۱ الف): پاداش، کسورات و کسر مساعده نامنفی‌اند؛ کاهش حقوق فقط از «کسورات» و افزایش فقط از
    // «پاداش». پیش‌تر کسورات منفی خالص فیش را بالا می‌برد ولی سند آن را صفر می‌گرفت (پرداخت بیش از بستانکار ۳۲۰۱)، با ناخالص
    // صفر فیش بی سند صادر می‌شد و کسر مساعده منفی بی‌صدا صفر می‌شد.
    const negativeParts = [
      totBonusesFin.isNegative() && 'پاداش',
      totDeductionsFin.isNegative() && 'کسورات',
      advanceDeductionFin.isNegative() && 'کسر مساعده',
      runningDeductionFin.isNegative() && 'کسر از حساب جاری همکار',
    ].filter(Boolean);
    if (negativeParts.length > 0) {
      throw new ValidationError(
        `${negativeParts.join('، ')} فیش نمی‌تواند منفی باشد؛ کاهش حقوق را در «کسورات» و افزایش را در «پاداش» وارد کنید.`,
        undefined,
        'PAYROLL_NEGATIVE_COMPONENT'
      );
    }
    // v9.0.329 (TD-861، تصمیم ت۵ الف): «سایر کسورات» بی شرح صادر نمی‌شود. پیش‌تر کادر «(بیمه/مالیات...)» نام داشت ولی چیزی
    // حساب نمی‌کرد، و مبلغ بی هیچ توضیحی به حساب ۳۲۰۲ می‌رفت.
    const deductionsNote = totDeductionsFin.isPositive() ? String(deductionsDescription ?? '').trim() : '';
    if (totDeductionsFin.isPositive() && !deductionsNote) {
      throw new ValidationError(
        'برای «سایر کسورات» شرح بنویسید، مثلاً بابت چه چیزی کسر می‌شود.',
        undefined,
        'PAYROLL_DEDUCTIONS_DESCRIPTION_REQUIRED'
      );
    }

    // V4.0.4 (TD-091 / Subphase 3.1): کل چرخه صدور فیش، قفل ردیفی کارکردها، محاسبه مالی و سند دوبل داخل یک تراکنش واحد اتمیک
    return idempotentTransaction(async (tx) => {
      const [pInfo] = await tx.select().from(personnel).where(and(eq(personnel.id, pId), eq(personnel.isDeleted, 0))).for('update');
      if (!pInfo) throw new NotFoundError('پرسنل انتخاب شده یافت نشد', undefined, 'PAYROLL_PERSONNEL_NOT_FOUND');

      // 1. Find pending work logs in this date range WITH ROW LOCKING (.for('update'))
      // v8.0.28 (TD-281): کارکرد فقط وقتی آزاد است که به فیش زنده‌ای پیوند نداشته باشد (بی‌فیش، یا فیشش حذف‌شده). پیش‌تر
      // کارکرد «pending» با پیوند به فیش زنده هم شمرده می‌شد ولی دوباره پیوند نمی‌خورد و در هر فیش بعدی تکرار می‌شد.
      const unlinkedOrOrphan = workLogFreeOfLivePayroll();
      const allPersonnelLogs = await tx.select()
        .from(pieceworkLogs)
        .where(and(
          eq(pieceworkLogs.personnelId, pId),
          eq(pieceworkLogs.isDeleted, 0),
          unlinkedOrOrphan
        ))
        .for('update');

      // v10.0.199 (TD-1085): فیش پیش‌پرداخت فقط حقوق ثابت را دربر می‌گیرد؛ کارکردهای دوره در فیش بعدی می‌آیند
      const eligibleLogs = isPrepayment ? [] : allPersonnelLogs.filter(log => {
        const d = toStorageDate(log.date);
        return !!d && d >= sDate && d <= eDate;
      });

      // 2. Fixed salary deduction & dedup within transaction
      // v8.0.30 (TD-284، تصمیم مالک محصول — گزینه ب): سهم حقوق ثابت برای هر ماه شمسیِ بازه، ماه ناقص به نسبت روزها، پس از
      // کسر سهم فیش‌های پیشین همان ماه (computeFixedSalaryShares). پیش‌تر هر فیش یک ماه کامل به ماه شمسی تاریخ شروعش
      // می‌گرفت: فیش دوماهه یک ماه و فیش نیم‌ماهه ماه کامل.
      const salaryType = String(pInfo.salaryType || 'none');
      const fixedIncluded = salaryType === 'monthly_fixed' || salaryType === 'mixed';
      let fixedPortionFin = fin(0);
      let fixedSalaryMonths: FixedSalaryMonthShare[] = [];
      let fixedDedupNote = '';
      // v9.0.268 (TD-808، تصمیم ت۴ الف): حقوق ثابت فقط تا تاریخ پایان همکاری (serviceEndOf)؛ دوره پس از آن بی حقوق ثابت
      const serviceEnd = serviceEndOf(pInfo);
      const fixedEnd = fixedSalaryPeriodEnd(sDate, eDate, serviceEnd);
      // v10.0.199 (TD-1086، طرح حقوق §۳.۴): حقوق ثابت از «آغاز همکاری» پرسنل؛ ماه نخست روزشمار
      const serviceStart = serviceStartOf(pInfo);
      const fixedStart = fixedEnd === null ? null : fixedSalaryPeriodStart(sDate, fixedEnd, serviceStart);
      if (isPrepayment && (!fixedIncluded || !fin(pInfo.monthlySalary || 0).greaterThan(0))) {
        throw new PrivateRefusalError(
          `فیش پیش‌پرداخت فقط حقوق ثابت را می‌پردازد و ${pInfo.fullName} حقوق ثابت ماهانه ندارد.`,
          422,
          'PAYROLL_PREPAYMENT_FIXED_SALARY_ONLY'
        );
      }
      if (fixedIncluded && fin(pInfo.monthlySalary || 0).greaterThan(0) && serviceEnd.kind === 'unknown') {
        throw new PrivateRefusalError(
          `${pInfo.fullName} «قطع همکاری» است ولی تاریخ پایان همکاری معتبری ندارد؛ پیش از صدور فیش با حقوق ثابت، تاریخ پایان همکاری را در پرونده پرسنل ثبت کنید.`,
          422,
          'PAYROLL_SERVICE_END_DATE_REQUIRED'
        );
      }
      if (fixedIncluded && fin(pInfo.monthlySalary || 0).greaterThan(0) && fixedEnd !== null && fixedStart !== null) {
        const priorFixedPayrolls = await tx.select({
          startDate: pieceworkPayrolls.startDate,
          totalFixedAmount: pieceworkPayrolls.totalFixedAmount,
          fixedSalaryMonths: pieceworkPayrolls.fixedSalaryMonths,
        })
        .from(pieceworkPayrolls)
        .where(and(
          eq(pieceworkPayrolls.personnelId, pId),
          eq(pieceworkPayrolls.isDeleted, 0)
        ))
        .for('update');

        const shares = computeFixedSalaryShares(pInfo.monthlySalary, fixedStart, fixedEnd, priorFixedPayrolls.flatMap(priorFixedGrantsOf));
        fixedPortionFin = shares.total;
        fixedSalaryMonths = shares.months;
        fixedDedupNote = [
          describeFixedSalaryShares(shares.months, pInfo.monthlySalary),
          fixedStart > sDate ? `حقوق ثابت از آغاز همکاری (${toPersianDigits(isoToJalaliDate(fixedStart))})` : '',
          fixedEnd < eDate ? `حقوق ثابت تا پایان همکاری (${toPersianDigits(isoToJalaliDate(fixedEnd))})` : '',
        ].filter(Boolean).join(' — ');
      }

      if (eligibleLogs.length === 0 && fixedPortionFin.lessThanOrEqual(0)) {
        if (fixedIncluded && serviceEnd.kind === 'ended' && fixedEnd === null) {
          throw payrollRefusal(`همکاری ${pInfo.fullName} در ${toPersianDigits(isoToJalaliDate(serviceEnd.endIso))} پایان یافته است؛ این بازه حقوق ثابت ندارد و کارکرد معوقی هم در آن نیست.`, 'PAYROLL_SERVICE_ENDED');
        }
        if (fixedIncluded && serviceStart && fixedEnd !== null && fixedStart === null) {
          throw payrollRefusal(`همکاری ${pInfo.fullName} در ${toPersianDigits(isoToJalaliDate(serviceStart))} آغاز می‌شود؛ این بازه حقوق ثابت ندارد و کارکرد معوقی هم در آن نیست.`, 'PAYROLL_SERVICE_NOT_STARTED');
        }
        if (isPrepayment) {
          throw payrollRefusal(`حقوق ثابت این بازه پیش‌تر در فیش‌های دیگر ${pInfo.fullName} داده شده است؛ فیش پیش‌پرداخت مبلغی ندارد.`, 'PAYROLL_PREPAYMENT_NOTHING_LEFT');
        }
        throw new AppError('هیچ کارکرد معوقی در این بازه زمانی برای پرسنل انتخاب‌شده پیدا نشد.', 400, 'PAYROLL_NO_PENDING_WORK');
      }

      // 3. Financial calculations with financialDecimal (TD-091)
      let pieceworkTotalFin = fin(0);
      for (const log of eligibleLogs) {
        pieceworkTotalFin = pieceworkTotalFin.add(log.totalAmount || 0);
      }

      // v8.0.29 (TD-282، تصمیم مالک محصول — گزینه الف): کسر مساعده بیش از مانده مساعده تسویه‌نشده پرسنل (از دفتر کل) رد
      // می‌شود. پیش‌تر پذیرفته می‌شد؛ حساب مساعده پرسنل بستانکار (منفی) و خالص پرداختنی او بی‌دلیل کم می‌شد.
      await assertAdvanceDeductionWithinBalance(tx, { personnelId: pId, fullName: pInfo.fullName, deduction: advanceDeductionFin });

      // v12 colleague sales part B (start plan §4.3): at most what the colleague owes on 3208 (personnel row locked above)
      await assertRunningDeductionWithinDebt(tx, { personnelId: pId, fullName: pInfo.fullName, deduction: runningDeductionFin, statusCode: 400 });

      // v10.0.210 (TD-1087، طرح حقوق §۳.۳): بیمه سهم کارگر و مالیات حقوق از خالص کم می‌شوند؛ سهم کارفرما هزینه کارفرماست
      const statutory = await resolvePayrollStatutory(tx, { person: pInfo, startIso: sDate, endIso: eDate, gross: pieceworkTotalFin.add(fixedPortionFin).add(totBonusesFin),
        entered: { employeeInsurance: input.employeeInsurance, employerInsurance: input.employerInsurance, incomeTax: input.incomeTax }, overrideReason: input.statutoryOverrideReason });

      const netFin = pieceworkTotalFin.add(fixedPortionFin).add(totBonusesFin).subtract(statutory.amounts.employeeInsurance)
        .subtract(statutory.amounts.incomeTax).subtract(totDeductionsFin).subtract(advanceDeductionFin).subtract(runningDeductionFin).round(4);

      if (netFin.isNegative()) {
        throw new AppError('جمع بیمه، مالیات، کسورات، کسر مساعده و کسر از حساب جاری همکار از اجزای فیش بیشتر است — مقادیر را اصلاح کنید.', 400, 'PAYROLL_NET_NEGATIVE');
      }

      // v10.0.222 (TD-1089، طرح حقوق §۳.۸، ت۱۴ الف): سهم عیدی از کارکرد و حقوق ثابت، بی پاداش و کسورات؛ از خالص کم نمی‌شود
      const eidi = await resolvePayslipEidiShare(tx, { personnelId: pId, endIso: eDate, base: pieceworkTotalFin.add(fixedPortionFin), eidiCovered: isEidiCovered(pInfo) });

      const pieceworkTotal = money(pieceworkTotalFin.round(4));
      const fixedPortion = money(fixedPortionFin.round(4));
      const totBonuses = money(totBonusesFin.round(4));
      const totDeductions = money(totDeductionsFin.round(4));
      const advanceDeduction = money(advanceDeductionFin.round(4));
      const net = money(netFin);

      // 4. Atomic Sequence Numbering from piecework_payroll_number_seq
      const seqResult = await tx.execute(sql`SELECT nextval('piecework_payroll_number_seq') AS num`);
      const seq = Number(seqResult.rows?.[0]?.num);
      const payrollNumber = `PAY-${seq}`;

      const defaultTitle = title && String(title).trim() ? String(title).trim() : `فیش کارکرد ${pInfo.fullName} (${isoToJalaliDate(sDate)} تا ${isoToJalaliDate(eDate)})`;
      const finalNotes = [isPrepayment ? `فیش پیش‌پرداخت: ${prepaymentReason}` : '', notes ? String(notes).trim() : '', fixedDedupNote].filter(Boolean).join(' | ');

      // 5. Insert payroll record
      const [newPayroll] = await tx.insert(pieceworkPayrolls).values({
        payrollNumber,
        personnelId: pId,
        startDate: sDate,
        endDate: eDate,
        title: defaultTitle,
        totalPieceworkAmount: pieceworkTotal,
        totalFixedAmount: fixedPortion,
        totalBonuses: totBonuses,
        totalDeductions: totDeductions,
        deductionsDescription: deductionsNote,
        advanceDeduction,
        runningAccountDeduction: money(runningDeductionFin.round(4)),
        netPayable: net,
        fixedSalaryMonths,
        // v10.0.193 (TD-1083، OBS-R2-48، طرح حقوق ت۱ الف): فیش پیش‌نویس صادر می‌شود و دارنده «تأیید فیش حقوق» جدا تأییدش
        // می‌کند. پیش‌تر هنگام صدور «تأییدشده» بود و میان صدور و پرداخت گام تأییدی نبود.
        status: 'draft',
        isPrepayment: isPrepayment ? 1 : 0,
        prepaymentReason,
        ...statutoryPayrollColumns(statutory),
        ...payslipEidiColumns(eidi),
        notes: finalNotes,
        createdById: currentUserId,
        isDeleted: 0
      }).returning();

      // 6. Link logs to payroll with atomic WHERE payrollId IS NULL guard
      const logIds = eligibleLogs.map(l => l.id);
      if (logIds.length > 0) {
        await tx.update(pieceworkLogs)
          .set({ payrollId: newPayroll.id, status: 'draft' })
          .where(and(
            inArray(pieceworkLogs.id, logIds),
            unlinkedOrOrphan
          ));
      }

      // 7. Synchronize double-entry journal voucher inside the same transaction
      // V4.0.5 (F-3 / TD-093): صدور الزامی سند دوبل حسابداری در حالت strict — جلوگیری از ایجاد فیش‌های معلق بدون سند
      const autoVoucher = await VoucherSyncService.autoCreateVoucherForPayroll(
        newPayroll.id,
        currentUserId,
        currentUsername,
        tx,
        { strict: true }
      );
      // v9.0.285 (TD-810): ردیف ممیزی صدور با عکس فیش، کارکردها و سند، در همان تراکنش
      await auditPayrollIssued(tx, newPayroll, { personnelName: pInfo.fullName, logIds, voucher: autoVoucher, statutory: statutoryAuditInfo(statutory), eidi: { jalaliYear: eidi.jalaliYear, share: eidi.share, warning: eidi.warning } }, { req: input.req, userId: currentUserId, username: currentUsername });

      return { status: 201, payroll: newPayroll, personnelName: pInfo.fullName, voucher: autoVoucher, statutoryWarning: statutory.warning, eidiWarning: eidi.warning };
    });
  }

  /** تغییر وضعیت فیش (به‌جز «paid» که فقط از مسیر خزانه‌داری مجاز است) و صدور/بررسی سند. */
  static async updatePayrollStatus(id: number, input: UpdatePayrollStatusInput) {
    // v9.0.269 (TD-816): تاریخ، روش و شماره پیگیری پرداخت فقط از مسیر «ثبت پرداخت» نوشته می‌شود؛ پیش‌تر این مسیر آن‌ها را
    // روی فیش پرداخت‌شده هم بازنویسی می‌کرد، حتی به «cheque» که TD-411 برای پرداخت حقوق ممنوع کرده است.
    const { status, notes } = input;

    // V10-4.4: گذار وضعیت به «paid» دیگر مستقیم مجاز نیست — فقط از مسیر خزانه‌داری
    if (status && String(status).trim().toLowerCase() === 'paid') {
      throw new ConflictError(
        'علامت‌گذاری دستی «پرداخت‌شده» مجاز نیست. پرداخت حقوق باید از طریق دکمه «ثبت پرداخت» با انتخاب حساب خزانه/بانک انجام شود تا تراکنش مالی و سند تسویه اتمیک صادر گردد.'
      );
    }

    const targetStatus = status ? String(status).trim().toLowerCase() : '';
    if (targetStatus && !MANUAL_PAYROLL_STATUSES.has(targetStatus)) {
      throw new ValidationError(
        // v9.0.328 (TD-815): پیام وضعیت را با برچسب فارسی می‌گوید، نه کد آن
        `وضعیت «${payrollStatusLabel(targetStatus)}» برای فیش حقوقی مجاز نیست؛ فقط «پیش‌نویس» و «تأییدشده» دستی تنظیم می‌شوند. پرداخت از «ثبت پرداخت» و ابطال از «ابطال فیش» انجام می‌شود.`
      );
    }

    const currentUserId = input.userId;
    const currentUsername = input.username;

    return idempotentTransaction(async (tx) => {
      // v10.0.222 (TD-1089): ترتیب قفل صدور فیش، پرسنل سپس فیش، تا جمع عیدی سال میان بررسی و نوشتن عوض نشود
      await lockPayrollPersonnel(tx, id);
      const [pay] = await tx.select().from(pieceworkPayrolls).where(and(eq(pieceworkPayrolls.id, id), eq(pieceworkPayrolls.isDeleted, 0))).for('update');
      if (!pay) throw new NotFoundError('فیش حقوقی یافت نشد', undefined, 'PAYROLL_NOT_FOUND');
      assertPayrollVersion(pay, input.version);
      if (targetStatus === 'draft' && pay.status !== 'draft') await assertEidiShareNotSettled(tx, pay);
      // v8.0.28 (TD-281): وضعیت فیشی که پرداخت دارد دستی عوض نمی‌شود (برگرداندنش به «approved» حذف آن را با پرداخت باقی‌مانده ممکن می‌کرد)
      if (targetStatus && (['paid', 'partially_paid'].includes(pay.status || '') || fin(pay.paidAmount ?? 0).isPositive())) {
        throw new ConflictError(`فیش ${pay.payrollNumber} پرداخت ثبت‌شده دارد؛ وضعیت آن فقط از مسیر پرداخت تغییر می‌کند.`);
      }
      // v10.0.193 (TD-1084، طرح حقوق ت۲ و ت۳ الف): صادرکننده فیش آن را تأیید نمی‌کند؛ مدیر سیستم مستثناست. v12: آخرین
      // ویرایشگر مبلغ و خود پرسنل هم نه
      if (targetStatus === 'approved' && pay.status === 'draft') {
        await assertPayrollDuty(tx, pay, currentUserId, 'approve');
        // v11: the issuer may pay what another user approved, so the approval is of the net that user saw
        if (input.expectedNetPayable !== undefined && !fin(input.expectedNetPayable).equals(fin(pay.netPayable ?? 0))) {
          throw new ConflictError(`خالص فیش ${pay.payrollNumber} پس از باز کردن آن عوض شده است؛ فیش را دوباره باز کنید و ببینید، سپس تأیید کنید.`, undefined, 'PAYROLL_CHANGED_SINCE_VIEWED');
        }
      }

      const updates: Partial<typeof pieceworkPayrolls.$inferInsert> = { version: pay.version + 1 };
      if (targetStatus) updates.status = targetStatus;
      // v11: who approved it, read by the issuer's pay rule; back to draft forgets it
      if (targetStatus === 'approved' && pay.status === 'draft') updates.approvedById = currentUserId ?? null;
      if (targetStatus === 'draft') updates.approvedById = null;
      if (notes !== undefined) updates.notes = String(notes).trim();

      await tx.update(pieceworkPayrolls).set(updates).where(eq(pieceworkPayrolls.id, id));

      // Also update attached logs status
      if (targetStatus) {
        await tx.update(pieceworkLogs)
          .set({ status: targetStatus })
          .where(eq(pieceworkLogs.payrollId, id));
      }

      // Trigger or verify journal voucher inside transaction
      let autoVoucher: { id: number; voucherNumber: number } | null = null;
      if (targetStatus === 'approved') {
        autoVoucher = await VoucherSyncService.autoCreateVoucherForPayroll(
          id,
          currentUserId,
          currentUsername,
          tx,
          { strict: true }
        );
      }
      // v9.0.285 (TD-810): قبل و بعد فیلدهای تغییرکرده و وضعیت با برچسب فارسی (پیش‌تر «به «draft»» پس از commit)
      await auditPayrollUpdated(tx, pay, { ...pay, ...updates } as typeof pay, autoVoucher, { req: input.req, userId: currentUserId, username: currentUsername });
      // v10.1.42 (messenger plan part 3, ت۳ الف): the personnel's linked user hears of the approval, without amounts
      // v10.1.62 (OBS-R2-13): and the PayrollApproved event goes to the outbox in the same transaction
      if (targetStatus === 'approved' && pay.status === 'draft') await onPayslipApproved(tx, pay, { ...pay, ...updates } as typeof pay, { userId: currentUserId, username: currentUsername });

      return { status: 200, payroll: pay, voucher: autoVoucher };
    });
  }

  /** ثبت یا همگام‌سازی صریح سند حسابداری فیش. */
  static async syncPayrollVoucher(id: number, audit: { userId?: number; username: string }) {
    return idempotentTransaction(async (tx) => {
      const [pay] = await tx.select().from(pieceworkPayrolls).where(and(eq(pieceworkPayrolls.id, id), eq(pieceworkPayrolls.isDeleted, 0))).for('update');
      if (!pay) throw new NotFoundError('فیش حقوقی یافت نشد', undefined, 'PAYROLL_NOT_FOUND');

      const voucher = await VoucherSyncService.autoCreateVoucherForPayroll(
        id,
        audit.userId,
        audit.username,
        tx,
        { strict: true }
      );

      if (!voucher) {
        throw new AppError('ایجاد سند حسابداری برای این فیش حقوقی ناموفق بود یا سرفصل‌های معین دستمزد تعریف نشده‌اند.', 400, 'PAYROLL_VOUCHER_NOT_CREATED');
      }

      return { status: 200, payroll: pay, voucher };
    });
  }

  /**
   * Cancels and soft-deletes a piecework payroll, reverses its financial voucher,
   * and unlinks its logs back to pending state (RULE 01 & RULE 09).
   */
  static async deletePayroll(
    payrollId: number,
    options?: {
      userId?: number;
      username?: string;
      reason?: string;
      externalTx?: DbExecutor;
      req?: unknown;
    }
  ): Promise<typeof pieceworkPayrolls.$inferSelect> {
    const operatorName = options?.username || 'سیستم';
    const operatorId = options?.userId ?? null;
    const reason = options?.reason || `ابطال و حذف فیش حقوقی`;

    const executeDelete = async (tx: DbExecutor) => {
      await lockPayrollPersonnel(tx, payrollId);
      const [pay] = await tx
        .select()
        .from(pieceworkPayrolls)
        .where(and(eq(pieceworkPayrolls.id, payrollId), eq(pieceworkPayrolls.isDeleted, 0)))
        .for('update');

      if (!pay) {
        throw new NotFoundError('فیش حقوقی یافت نشد');
      }

      // V4.0.33: Guard against deleting payrolls with treasury payment records
      if (['paid', 'partially_paid'].includes(pay.status || '')) {
        throw new BadRequestError(
          'این فیش حقوقی دارای تراکنش پرداخت خزانه‌ای ثبت‌شده است؛ ابطال آن مجاز نیست مگر اینکه ابتدا تراکنش‌های پرداخت آن در بخش خزانه ابطال گردند.'
        );
      }

      // Check linked voucher
      // TD-242: سند فیش فقط از پیوند صریح source_payroll_id (یا سند قدیمی بدون پیوند با الگوی دقیق VoucherSync)؛
      // پیش‌تر (reference_module = 'payroll', reference_id = شناسه فیش) سند معکوس/اصلاحیِ سند فیش دیگری را — که
      // reference_id آن شناسه «سند حسابداری مبدأ» است — برمی‌گرداند و ابطال فیش آن را معکوس یا حذف می‌کرد.
      const voucherCandidates = await tx
        .select()
        .from(journalVouchers)
        .where(payrollVouchersWhere(payrollId, pay.payrollNumber))
        .orderBy(asc(journalVouchers.id))
        .for('update');

      const linkedVouchers: typeof voucherCandidates = [];
      for (const v of voucherCandidates) {
        if (v.sourcePayrollId === payrollId) {
          linkedVouchers.push(v);
          continue;
        }
        if (!isLegacyPayrollVoucher(v, payrollId, pay.payrollNumber)) continue;
        // سند قدیمی بدون پیوند که حسابدار قبلاً معکوسش کرده است دوباره معکوس نمی‌شود (همان رفتار TD-193 برای اسناد انبار)
        const [alreadyReversed] = await tx.select({ id: journalVouchers.id }).from(journalVouchers)
          .where(and(
            eq(journalVouchers.referenceId, v.id),
            eq(journalVouchers.referenceNumber, `REV-V${v.voucherNumber}`),
            eq(journalVouchers.isDeleted, 0)
          ));
        if (!alreadyReversed) linkedVouchers.push(v);
      }

      // v10.0.222 (TD-1089): سهم عیدی پرداخت‌شده در فیش عیدی آزاد نمی‌شود
      await assertEidiShareNotSettled(tx, pay);
      const permanentVoucher = linkedVouchers.find(v => v.status === 'permanent');
      if (permanentVoucher) {
        throw new BadRequestError(
          `سند حسابداری شماره #${permanentVoucher.voucherNumber} قطعی شده است و امکان ابطال فیش حقوقی وجود ندارد.`
        );
      }

      // تأییدشده: سند معکوس؛ پیش‌نویس: حذف نرم با کنترل سال مالی باز — v8.0.2 (TD-251) همان قاعده مشترک همه ابطال‌ها
      for (const linkedVoucher of linkedVouchers) {
        await VoucherService.voidSourceVoucher({
          voucherId: linkedVoucher.id,
          reason: `${reason} #${pay.payrollNumber || payrollId}`,
          userId: operatorId ?? undefined,
          username: operatorName,
          externalTx: tx,
          allowReversalOfReversal: true
        });
      }

      // Unlink logs back to pending
      const freedLogs = await tx
        .update(pieceworkLogs)
        .set({ payrollId: null, status: 'pending' })
        .where(eq(pieceworkLogs.payrollId, payrollId))
        .returning({ id: pieceworkLogs.id });

      // Soft delete payroll
      const [updatedPay] = await tx
        .update(pieceworkPayrolls)
        .set({ isDeleted: 1 })
        .where(eq(pieceworkPayrolls.id, payrollId))
        .returning();

      // v9.0.285 (TD-810): عکس فیش، دلیل، سندهای باطل‌شده و کارکردهای آزادشده در همان تراکنش
      await auditPayrollDeleted(tx, pay, {
        reason,
        voidedVoucherIds: linkedVouchers.map(v => v.id),
        freedLogIds: freedLogs.map(l => l.id),
      }, { req: options?.req, userId: operatorId ?? undefined, username: operatorName });
      // v10.1.66 (ت۴۰): a payslip past draft told its subscribers so; its delete is told too, in this transaction
      await onPayslipDeleted(tx, pay, updatedPay || pay, { userId: operatorId ?? undefined, username: operatorName });

      return updatedPay || pay;
    };

    return options?.externalTx ? executeDelete(options.externalTx) : idempotentTransaction(executeDelete);
  }
}
