import type { LinkedAccountState } from '../lib/personnel/personnelAccountClose';
import type { FixedSalaryMonthShare } from '../lib/payroll/fixedSalaryProration';
import type { SalaryTerm } from '../lib/payroll/salaryTerms';
import type { StatutoryCalculated } from '../lib/payroll/statutoryDeductions';

export interface Personnel {
  id: number;
  firstName?: string;
  lastName?: string;
  fullName: string;
  personnelCode?: string;
  userId?: number | null;
  username?: string;
  /** the linked account: live, closed, or live and linked to another live file too; null without one (dossier readers only) */
  accountState?: LinkedAccountState | null;
  gender?: string;
  birthDate?: string;
  nationality?: string;
  nationalId?: string;
  phone?: string;
  employmentStatus?: string;
  // V10-4.4: مدل حقوق — 'none' | 'piecework' | 'monthly_fixed' | 'mixed'
  salaryType?: 'none' | 'piecework' | 'monthly_fixed' | 'mixed';
  monthlySalary?: number | string | null;
  /** v12: every salary by its start day; empty until a second salary is entered */
  salaryTerms?: SalaryTerm[];
  jobTitle?: string;
  education?: string;
  startDate?: string;
  // v10.0.210 (TD-1087): «مشمول بیمه» و «مشمول مالیات حقوق» (۰ / ۱)
  isInsuranceCovered?: number;
  isTaxCovered?: number;
  isEidiCovered?: number;
  // v10.2 package 9: «روز تولد به همکاران نشان داده شود» (0 / 1)
  isBirthdayVisible?: number;
  endDate?: string;
  terminationReason?: string;
  specializedSkills?: string;
  otherSkills?: string;
  referralSource?: string;
  cardNumber?: string;
  accountNumber?: string;
  shebaNumber?: string;
  bankName?: string;
  nobitexUsername?: string;
  nobitexPassword?: string;
  address?: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
  isDeleted?: number;
  /** نسخه قفل خوش‌بینانه؛ فرم ویرایش همان را برمی‌گرداند (TD-442) */
  version?: number;
}

export interface PieceworkTask {
  id: number;
  version: number;
  code: string;
  title: string;
  category?: string;
  defaultRate: number;
  unit: string;
  description?: string;
  isActive?: number;
  createdAt?: string;
  updatedAt?: string;
  isDeleted?: number;
  previousRate?: number;
  rateChangesCount?: number;
}

export interface PieceworkTaskRateHistory {
  id: number;
  taskId: number;
  taskCode?: string;
  taskTitle?: string;
  oldRate: number;
  newRate: number;
  changeType: 'create' | 'rate_change' | 'excel_import' | 'title_change' | 'archived' | 'restored';
  reason?: string;
  changedByUserId?: number | null;
  changedByUsername?: string;
  effectiveDate: string;
  createdAt?: string;
}

export interface PieceworkPersonnelRate {
  id: number;
  personnelId: number;
  taskId: number;
  customRate: number;
  updatedAt?: string;
}

export interface PieceworkLog {
  id: number;
  personnelId: number;
  personnelName?: string;
  personnelCode?: string;
  taskId: number;
  taskTitle?: string;
  taskCode?: string;
  taskCategory?: string;
  projectId?: number | null;
  projectCode?: string;
  projectTitle?: string;
  unit?: string;
  date: string;
  date_iso?: string;
  dateIso?: string;
  quantity: number;
  unitRate: number;
  totalAmount: number;
  notes?: string;
  payrollId?: number | null;
  status?: string;
  createdById?: number;
  createdByUsername?: string;
  createdAt?: string;
  /** v12 (migration 0039): the record version an edit sends back */
  version?: number;
}

/** v12: an approval or a return to draft goes with the payslip the user saw (its version, and the net of an approval) */
export type UpdatePayrollStatus = (seen: Pick<PieceworkPayroll, 'id' | 'version' | 'netPayable'>, status: 'draft' | 'approved') => void;

export interface PieceworkPayroll {
  id: number;
  payrollNumber: string;
  personnelId: number;
  personnelName?: string;
  personnelCode?: string;
  jobTitle?: string;
  cardNumber?: string;
  shebaNumber?: string;
  bankName?: string;
  nobitexUsername?: string;
  startDate: string;
  endDate: string;
  title: string;
  totalPieceworkAmount: number;
  // V10-4.4: سهم حقوق ثابت در فیش (monthly_fixed / mixed)
  totalFixedAmount?: number;
  // v8.0.30 (TD-284): سهم حقوق ثابت به تفکیک ماه شمسی
  fixedSalaryMonths?: FixedSalaryMonthShare[];
  // V1.9.0: کسر از مساعده/وام پرسنلی (بستانکار حساب مساعده در سند تسویه)
  advanceDeduction?: number;
  advance_deduction?: number;
  /** v12 colleague sales part B (migration 0040): «کسر از حساب جاری همکار» */
  runningAccountDeduction?: number;
  totalBonuses: number;
  /** v12 evaluation (migration `sales_commission`): «پورسانت فروش»، what the calculation gave it (null = none was calculated) and why another amount is paid */
  salesCommission?: number | string;
  salesCommissionCalculated?: number | string | null;
  salesCommissionReason?: string;
  totalDeductions: number;
  // v9.0.329 (TD-861): شرح «سایر کسورات»
  deductionsDescription?: string;
  // v10.0.210 (TD-1087): کسورات قانونی؛ بیمه سهم کارفرما هزینه کارفرماست و از خالص کم نمی‌شود
  employeeInsurance?: number | string;
  employerInsurance?: number | string;
  incomeTax?: number | string;
  statutoryOverrideReason?: string | null;
  statutoryCalculated?: StatutoryCalculated | null;
  isStatutorySplit?: number;
  // v10.0.222 (TD-1089): سهم عیدی فیش عادی، یا عیدی و بخش انباشته فیش عیدی؛ جمع سهم تأییدشده سال
  eidiAmount?: number | string;
  eidiFromAccrual?: number | string;
  eidiYear?: number | null;
  isEidi?: number;
  eidiYearAccrued?: number | string;
  netPayable: number;
  // V4.0.33: پرداخت چندمرحله‌ای حقوق
  paidAmount?: number;
  paid_amount?: number;
  remainingAmount?: number;
  status: 'draft' | 'approved' | 'partially_paid' | 'paid';
  paymentDate?: string;
  paymentMethod?: string;
  paymentReference?: string;
  notes?: string;
  items?: PieceworkLog[];
  createdAt?: string;
  /** v10.0.193 (TD-1084): صادرکننده فیش؛ او فیش را تأیید نمی‌کند و v11: پس از تأیید کاربر دیگری آن را می‌پردازد */
  createdById?: number | null;
  /** v11: کاربری که فیش را تأیید کرد؛ فیش تأییدشده پیش از v11 آن را ندارد */
  approvedById?: number | null;
  /** v12: کاربری که آخرین بار مبلغ فیش پیش‌نویس را عوض کرد؛ او هم آن را تأیید نمی‌کند */
  amountsEditedById?: number | null;
  /** v12: کاربر پیوندخورده به پرسنل فیش؛ او فیش خودش را تأیید و پرداخت نمی‌کند */
  personnelUserId?: number | null;
  /** v12: نسخهٔ فیش که ویرایش، تأیید و بازگشت به پیش‌نویس پس می‌فرستند */
  version?: number;
  isPrepayment?: number | null;
  prepaymentReason?: string | null;
  voucherId?: number | null;
  voucherNumber?: number | string | null;
  voucherStatus?: string | null;
  isVoucherSynced?: boolean;
}
