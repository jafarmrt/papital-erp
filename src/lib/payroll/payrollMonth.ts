import { jalaliMonthRange } from '../piecework/workLogList.js';

/**
 * v12, request 14: a payslip is issued for a Jalali month («مرداد ۱۴۰۵») instead of two dates typed by hand. A month is
 * `YYYY/MM`; its period is its first and last day as Jalali `YYYY/MM/DD`, the form the payslip window holds its dates in.
 */
export function payrollMonthPeriod(year: number, month: number): { startDate: string; endDate: string } | null {
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return jalaliMonthRange(`${year}/${String(month).padStart(2, '0')}/01`);
}

/** The month a period covers from its first to its last day, or null for any other period */
export function wholePayrollMonth(startDate: string, endDate: string): { year: number; month: number } | null {
  const range = jalaliMonthRange(startDate);
  if (!range || range.startDate !== startDate || range.endDate !== endDate) return null;
  return { year: Number(startDate.slice(0, 4)), month: Number(startDate.slice(5, 7)) };
}
