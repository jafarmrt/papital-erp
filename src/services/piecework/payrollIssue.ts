import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { personnel, pieceworkLogs, pieceworkPayrolls } from '../../db/schema.js';
import { AppError, BadRequestError, NotFoundError, PrivateRefusalError, ValidationError } from '../../errors/customErrors.js';
import { isoToJalaliDate, toStorageDate } from '../../utils.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { advanceWithinNet } from '../../lib/payroll/advanceOffer.js';
import { isEidiCovered } from '../../lib/payroll/eidi.js';
import { computeFixedSalaryShares, describeFixedSalaryShares, priorFixedGrantsOf, type FixedSalaryMonthShare } from '../../lib/payroll/fixedSalaryProration.js';
import { fixedSalaryPeriodEnd, fixedSalaryPeriodStart, payrollPrepaymentError, serviceBoundsOf, serviceEndOf, serviceStartOf } from '../../lib/payroll/payrollPeriod.js';
import { hasFixedSalaryBetween } from '../../lib/payroll/salaryTerms.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { VoucherSyncService } from '../accounting/voucherSync.service.js';
import { salaryTermsOfPersonnel } from '../personnel/personnelSalaryTerms.js';
import { commissionPayrollColumns, resolvePayslipCommission } from '../salesCommission/payslipCommission.js';
import { payslipEidiColumns, resolvePayslipEidiShare } from './payrollEidi.js';
import { assertAdvanceDeductionWithinBalance, assertRunningDeductionWithinDebt } from './payrollRunningAccount.js';
import { resolvePayrollStatutory, statutoryAuditInfo, statutoryPayrollColumns, type StatutoryEntryInput } from './payrollStatutory.js';
import { statutoryMonthNote, statutoryRefusalHint } from './payrollStatutoryMonth.js';
import { auditPayrollIssued } from './pieceworkAudit.js';
import { workLogFreeOfLivePayroll } from './workLogPayrollLink.js';

/**
 * v12, request 22: the issue of a payslip in three steps, so one payslip, the month's payslips and the month's list read
 * one calculation: `checkedPayslipRequest` (the request alone, before any transaction), `preparePayslip` (every figure and
 * every refusal, no write) and `writePayslip` (number, row, work logs, voucher and audit).
 */

/**
 * A refusal of the payslip request that names the personnel or an amount, answered 400 like the route's
 * `{ status: 400, error }` before (TD-1386); its text never reaches the error log (`PrivateRefusalError`, review of #380).
 * A refusal naming neither is a plain `AppError` with the same status, so the log keeps its text.
 */
const payrollRefusal = (message: string, code: string) => new PrivateRefusalError(message, 400, code);

type AmountInput = number | string;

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
  /** v12 evaluation: «پورسانت فروش»; left out = the calculated amount, another one needs the reason */
  salesCommission?: AmountInput;
  salesCommissionReason?: string;
  notes?: string;
  /** فیش پیش‌پرداخت: دوره‌ای که پایانش پس از امروز است، فقط حقوق ثابت، با دلیل الزامی (TD-1085) */
  isPrepayment?: boolean;
  prepaymentReason?: string;
  userId?: number;
  username: string;
  /** درخواست Express برای IP ردیف ممیزی (TD-810) */
  req?: unknown;
}

/** The checks that read the request alone, refused before a transaction opens. */
export async function checkedPayslipRequest(input: GeneratePayrollInput) {
  const { personnelId, startDate, endDate, bonuses, totalBonuses, deductions, totalDeductions, deductionsDescription, advanceDeduction: reqAdvanceDeduction } = input;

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

  return {
    pId, sDate, eDate, isPrepayment, prepaymentReason, totBonusesFin, totDeductionsFin, deductionsNote, advanceDeductionFin, runningDeductionFin,
    statutoryEntry: { employeeInsurance: input.employeeInsurance, employerInsurance: input.employerInsurance, incomeTax: input.incomeTax },
    statutoryOverrideReason: input.statutoryOverrideReason,
    commissionEntry: { amount: input.salesCommission, reason: input.salesCommissionReason },
  };
}

export type PayslipRequest = Awaited<ReturnType<typeof checkedPayslipRequest>>;

export interface PreparePayslipOptions {
  /** `true` when the payslip is written after this; the month's list only reads, so it takes no row lock */
  lock: boolean;
  /** the advance is not chosen yet: take this outstanding balance up to the payslip's net instead of the request's amount */
  offeredAdvance?: FinancialDecimal;
}

/**
 * Every figure of the payslip and every refusal, without a write. The caller that writes locks the personnel row here (and
 * its work logs and earlier payslips), so nobody else issues for this person until its transaction ends.
 */
export async function preparePayslip(tx: DbExecutor, request: PayslipRequest, options: PreparePayslipOptions) {
  const { pId, sDate, eDate, isPrepayment, totBonusesFin, totDeductionsFin, runningDeductionFin } = request;
  const personRead = tx.select().from(personnel).where(and(eq(personnel.id, pId), eq(personnel.isDeleted, 0)));
  const [person] = options.lock ? await personRead.for('update') : await personRead;
  if (!person) throw new NotFoundError('پرسنل انتخاب شده یافت نشد', undefined, 'PAYROLL_PERSONNEL_NOT_FOUND');

  // 1. Find pending work logs in this date range WITH ROW LOCKING (.for('update'))
  // v8.0.28 (TD-281): کارکرد فقط وقتی آزاد است که به فیش زنده‌ای پیوند نداشته باشد (بی‌فیش، یا فیشش حذف‌شده). پیش‌تر
  // کارکرد «pending» با پیوند به فیش زنده هم شمرده می‌شد ولی دوباره پیوند نمی‌خورد و در هر فیش بعدی تکرار می‌شد.
  const unlinkedOrOrphan = workLogFreeOfLivePayroll();
  const logsRead = tx.select()
    .from(pieceworkLogs)
    .where(and(
      eq(pieceworkLogs.personnelId, pId),
      eq(pieceworkLogs.isDeleted, 0),
      unlinkedOrOrphan
    ));
  const allPersonnelLogs = options.lock ? await logsRead.for('update') : await logsRead;

  // v10.0.199 (TD-1085): فیش پیش‌پرداخت فقط حقوق ثابت را دربر می‌گیرد؛ کارکردهای دوره در فیش بعدی می‌آیند
  const eligibleLogs = isPrepayment ? [] : allPersonnelLogs.filter(log => {
    const d = toStorageDate(log.date);
    return !!d && d >= sDate && d <= eDate;
  });

  // 2. Fixed salary deduction & dedup within transaction
  // v8.0.30 (TD-284، تصمیم مالک محصول — گزینه ب): سهم حقوق ثابت برای هر ماه شمسیِ بازه، ماه ناقص به نسبت روزها، پس از
  // کسر سهم فیش‌های پیشین همان ماه (computeFixedSalaryShares). پیش‌تر هر فیش یک ماه کامل به ماه شمسی تاریخ شروعش
  // می‌گرفت: فیش دوماهه یک ماه و فیش نیم‌ماهه ماه کامل.
  // v12: هر روز دوره با حقوقی که همان روز برقرار بوده (salaryTerms)، نه با حقوق امروز پرونده
  const salaryTerms = await salaryTermsOfPersonnel(tx, person);
  const fixedIncluded = hasFixedSalaryBetween(salaryTerms, sDate, eDate);
  let fixedPortionFin = fin(0);
  let fixedSalaryMonths: FixedSalaryMonthShare[] = [];
  let fixedDedupNote = '';
  // v9.0.268 (TD-808، تصمیم ت۴ الف): حقوق ثابت فقط تا تاریخ پایان همکاری (serviceEndOf)؛ دوره پس از آن بی حقوق ثابت
  const serviceEnd = serviceEndOf(person);
  const fixedEnd = fixedSalaryPeriodEnd(sDate, eDate, serviceEnd);
  // v10.0.199 (TD-1086، طرح حقوق §۳.۴): حقوق ثابت از «آغاز همکاری» پرسنل؛ ماه نخست روزشمار
  const serviceStart = serviceStartOf(person);
  const fixedStart = fixedEnd === null ? null : fixedSalaryPeriodStart(sDate, fixedEnd, serviceStart);
  if (isPrepayment && !fixedIncluded) {
    throw new PrivateRefusalError(
      `فیش پیش‌پرداخت فقط حقوق ثابت را می‌پردازد و ${person.fullName} حقوق ثابت ماهانه ندارد.`,
      422,
      'PAYROLL_PREPAYMENT_FIXED_SALARY_ONLY'
    );
  }
  if (fixedIncluded && serviceEnd.kind === 'unknown') {
    throw new PrivateRefusalError(
      `${person.fullName} «قطع همکاری» است ولی تاریخ پایان همکاری معتبری ندارد؛ پیش از صدور فیش با حقوق ثابت، تاریخ پایان همکاری را در پرونده پرسنل ثبت کنید.`,
      422,
      'PAYROLL_SERVICE_END_DATE_REQUIRED'
    );
  }
  if (fixedIncluded && fixedEnd !== null && fixedStart !== null) {
    const priorRead = tx.select({
      startDate: pieceworkPayrolls.startDate,
      endDate: pieceworkPayrolls.endDate,
      totalFixedAmount: pieceworkPayrolls.totalFixedAmount,
      fixedSalaryMonths: pieceworkPayrolls.fixedSalaryMonths,
    })
    .from(pieceworkPayrolls)
    .where(and(
      eq(pieceworkPayrolls.personnelId, pId),
      eq(pieceworkPayrolls.isDeleted, 0)
    ));
    const priorFixedPayrolls = options.lock ? await priorRead.for('update') : await priorRead;

    const service = serviceBoundsOf(person);
    const shares = computeFixedSalaryShares(salaryTerms, fixedStart, fixedEnd, priorFixedPayrolls.flatMap(p => priorFixedGrantsOf(p, service)));
    fixedPortionFin = shares.total;
    fixedSalaryMonths = shares.months;
    fixedDedupNote = [
      describeFixedSalaryShares(shares.months, salaryTerms),
      fixedStart > sDate ? `حقوق ثابت از آغاز همکاری (${toPersianDigits(isoToJalaliDate(fixedStart))})` : '',
      fixedEnd < eDate ? `حقوق ثابت تا پایان همکاری (${toPersianDigits(isoToJalaliDate(fixedEnd))})` : '',
    ].filter(Boolean).join(' — ');
  }

  // v12 evaluation: what a seller earned up to the end of the period and no payslip gave yet; the personnel row is locked above
  const commission = await resolvePayslipCommission(tx, { personnelId: pId, fullName: person.fullName, startIso: sDate, endIso: eDate, isPrepayment }, request.commissionEntry.amount, request.commissionEntry.reason);

  if (eligibleLogs.length === 0 && fixedPortionFin.lessThanOrEqual(0) && !fin(commission.amount).isPositive()) {
    if (fixedIncluded && serviceEnd.kind === 'ended' && fixedEnd === null) {
      throw payrollRefusal(`همکاری ${person.fullName} در ${toPersianDigits(isoToJalaliDate(serviceEnd.endIso))} پایان یافته است؛ این بازه حقوق ثابت ندارد و کارکرد معوقی هم در آن نیست.`, 'PAYROLL_SERVICE_ENDED');
    }
    if (fixedIncluded && serviceStart && fixedEnd !== null && fixedStart === null) {
      throw payrollRefusal(`همکاری ${person.fullName} در ${toPersianDigits(isoToJalaliDate(serviceStart))} آغاز می‌شود؛ این بازه حقوق ثابت ندارد و کارکرد معوقی هم در آن نیست.`, 'PAYROLL_SERVICE_NOT_STARTED');
    }
    if (isPrepayment) {
      throw payrollRefusal(`حقوق ثابت این بازه پیش‌تر در فیش‌های دیگر ${person.fullName} داده شده است؛ فیش پیش‌پرداخت مبلغی ندارد.`, 'PAYROLL_PREPAYMENT_NOTHING_LEFT');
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
  if (options.offeredAdvance === undefined) {
    await assertAdvanceDeductionWithinBalance(tx, { personnelId: pId, fullName: person.fullName, deduction: request.advanceDeductionFin });
  }

  // v12 colleague sales part B (start plan §4.3): at most what the colleague owes on 3208 (personnel row locked above)
  await assertRunningDeductionWithinDebt(tx, { personnelId: pId, fullName: person.fullName, deduction: runningDeductionFin, statusCode: 400 });

  // v10.0.210 (TD-1087، طرح حقوق §۳.۳): بیمه سهم کارگر و مالیات حقوق از خالص کم می‌شوند؛ سهم کارفرما هزینه کارفرماست
  const grossFin = pieceworkTotalFin.add(fixedPortionFin).add(totBonusesFin).add(commission.amount);
  const statutory = await resolvePayrollStatutory(tx, { person: person, period: { startIso: sDate, endIso: eDate }, gross: grossFin, commission: commission.amount,
    entered: request.statutoryEntry, overrideReason: request.statutoryOverrideReason });

  const beforeAdvanceFin = grossFin.subtract(statutory.amounts.employeeInsurance)
    .subtract(statutory.amounts.incomeTax).subtract(totDeductionsFin).subtract(runningDeductionFin);
  const advanceDeductionFin = options.offeredAdvance === undefined ? request.advanceDeductionFin : advanceWithinNet(options.offeredAdvance, beforeAdvanceFin);
  const netFin = beforeAdvanceFin.subtract(advanceDeductionFin).round(4);

  if (netFin.isNegative()) {
    // the hint names amounts of the person, so the text stays out of the error log
    throw payrollRefusal(`جمع بیمه، مالیات، کسورات، کسر مساعده و کسر از حساب جاری همکار از اجزای فیش بیشتر است — مقادیر را اصلاح کنید.${statutoryRefusalHint(statutory)}`, 'PAYROLL_NET_NEGATIVE');
  }

  // v10.0.222 (TD-1089، طرح حقوق §۳.۸، ت۱۴ الف): سهم عیدی از کارکرد و حقوق ثابت، بی پاداش، پورسانت و کسورات؛ از خالص کم نمی‌شود
  const eidi = await resolvePayslipEidiShare(tx, { personnelId: pId, endIso: eDate, base: pieceworkTotalFin.add(fixedPortionFin), eidiCovered: isEidiCovered(person) });

  return { ...request, person, eligibleLogs, pieceworkTotalFin, fixedPortionFin, fixedSalaryMonths, fixedDedupNote, commission, statutory, eidi, advanceDeductionFin, netFin };
}

export type PreparedPayslip = Awaited<ReturnType<typeof preparePayslip>>;

/** Writes a prepared payslip: its number, row, work logs, voucher and audit row, in the caller's transaction. */
export async function writePayslip(tx: DbExecutor, prepared: PreparedPayslip, input: Pick<GeneratePayrollInput, 'title' | 'notes' | 'userId' | 'username' | 'req'>) {
  const { pId, sDate, eDate, isPrepayment, prepaymentReason, deductionsNote, person, eligibleLogs, pieceworkTotalFin, fixedPortionFin, fixedSalaryMonths,
    fixedDedupNote, commission, statutory, eidi, totBonusesFin, totDeductionsFin, runningDeductionFin, advanceDeductionFin, netFin } = prepared;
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

  const defaultTitle = input.title && String(input.title).trim() ? String(input.title).trim() : `فیش کارکرد ${person.fullName} (${isoToJalaliDate(sDate)} تا ${isoToJalaliDate(eDate)})`;
  const finalNotes = [isPrepayment ? `فیش پیش‌پرداخت: ${prepaymentReason}` : '', input.notes ? String(input.notes).trim() : '', fixedDedupNote, statutoryMonthNote(statutory)].filter(Boolean).join(' | ');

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
    ...commissionPayrollColumns(commission),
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
    createdById: input.userId,
    isDeleted: 0
  }).returning();

  // 6. Link logs to payroll with atomic WHERE payrollId IS NULL guard
  const logIds = eligibleLogs.map(l => l.id);
  if (logIds.length > 0) {
    await tx.update(pieceworkLogs)
      .set({ payrollId: newPayroll.id, status: 'draft' })
      .where(and(
        inArray(pieceworkLogs.id, logIds),
        workLogFreeOfLivePayroll()
      ));
  }

  // 7. Synchronize double-entry journal voucher inside the same transaction
  // V4.0.5 (F-3 / TD-093): صدور الزامی سند دوبل حسابداری در حالت strict — جلوگیری از ایجاد فیش‌های معلق بدون سند
  const autoVoucher = await VoucherSyncService.autoCreateVoucherForPayroll(
    newPayroll.id,
    input.userId,
    input.username,
    tx,
    { strict: true }
  );
  // v9.0.285 (TD-810): ردیف ممیزی صدور با عکس فیش، کارکردها و سند، در همان تراکنش
  await auditPayrollIssued(tx, newPayroll, { personnelName: person.fullName, logIds, voucher: autoVoucher, statutory: statutoryAuditInfo(statutory), eidi: { jalaliYear: eidi.jalaliYear, share: eidi.share, warning: eidi.warning } }, { req: input.req, userId: input.userId, username: input.username });

  return { status: 201, payroll: newPayroll, personnelName: person.fullName, voucher: autoVoucher, statutoryWarning: statutory.warning, eidiWarning: eidi.warning };
}
