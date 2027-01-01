/**
 * v12, request 22: what «صدور فیش‌های ماه» and «تأیید انتخاب‌شده‌ها» send and read. Amounts are in rial, as the
 * payslip stores them, so the net the user saw is the net the server compares.
 */

/** at most this many payslips are issued or approved in one request */
export const PAYROLL_MONTH_MAX_ROWS = 200;

export interface PayrollMonthEntry {
  personnelId: number;
  bonuses?: number | string;
  deductions?: number | string;
  deductionsDescription?: string;
  /** left out: the server offers what the colleague owes, up to the payslip's net */
  advanceDeduction?: number | string;
  runningAccountDeduction?: number | string;
}

export interface PayrollMonthFigures {
  workCount: number;
  work: number;
  fixed: number;
  bonuses: number;
  /** v12 evaluation: «پورسانت فروش», always the calculated amount here */
  commission: number;
  deductions: number;
  employeeInsurance: number;
  incomeTax: number;
  advanceDeduction: number;
  runningAccountDeduction: number;
  net: number;
}

export interface PayrollMonthRow {
  personnelId: number;
  fullName: string;
  /** the live payslips that already cover days of this month */
  payslips: Array<{ id: number; payrollNumber: string; status: string }>;
  /** null when no payslip can be issued with these entries; then `problem` says why */
  figures: PayrollMonthFigures | null;
  problem: string | null;
  /** the month's payslips of this colleague already hold everything: nothing is left to issue */
  nothingLeft: boolean;
  outstandingAdvance: number;
  runningAccountDebt: number;
  /** what the user should know about a payslip that can be issued (a statutory or eidi notice) */
  warnings: string[];
}

export interface PayrollMonthPreview {
  year: number;
  month: number;
  startDate: string;
  endDate: string;
  rows: PayrollMonthRow[];
}

export interface PayrollMonthIssued {
  payslips: Array<{ id: number; payrollNumber: string; personnelId: number; netPayable: number }>;
  totalNet: number;
}

export interface PayrollSelectedApproved {
  payslips: Array<{ id: number; payrollNumber: string; voucherNumber: number | null }>;
  totalNet: number;
}
