import { describe, expect, it } from 'vitest';
import { looksLikePayslipReference, payslipMonth, payslipReferenceOf } from '../../lib/payroll/payslipReference';

// v12, request 27: what «شماره مرجع-فاکتور» of a wages row names

const PAID_ON = '2026-12-24'; // 1405/10/03
const read = (cell: string) => {
  const found = payslipReferenceOf(cell, PAID_ON);
  return found && (found.kind === 'number' ? found.payrollNumber : found.month);
};

describe('the payslip a wages row names', () => {
  it('reads a payslip number with Persian or Latin digits', () => {
    expect(['PAY-12', 'pay-12', 'PAY-۱۲', ' PAY 12 ', 'فیش PAY-012', '\u2066PAY-12\u2069', '\u200fPAY\u201112', 'شماره فیش حقوقی PAY-12'].map(read)).toEqual(Array(8).fill('PAY-12'));
  });

  it('reads a month by its name or number, without a year the last one up to the payment', () => {
    expect(['آذر', 'آذر ۱۴۰۵', 'آذر ماه', 'حقوق آذر', 'اذر', '1405/09', '۱۴۰۵-۹', 'دستمزد آذر', 'آذر سال ۱۴۰۵', '\u200fآذر'].map(read)).toEqual(Array(10).fill('1405/09'));
    expect(['دی', 'بهمن', 'اسفند ۱۴۰۵'].map(read)).toEqual(['1405/10', '1404/11', '1405/12']);
  });

  it('takes anything else, a bare number too, for no payslip', () => {
    expect(['', '9', '۱۲', '140509', '1405/13', '1405/09/30', 'PAY-', 'PAY-0', 'PAY-12-3', 'TRX-12', 'آذرخش', 'آذر 9999'].map(read)).toEqual(Array(12).fill(null));
    expect(payslipReferenceOf(undefined, PAID_ON)).toBeNull();
  });

  it('knows a cell that reads like a payslip or month but names none', () => {
    for (const cell of ['PAY-1002 و PAY-1004', 'PAY-12 آذر', 'آذر و دی', '1405 آذر', '09/1405', '1405/09/30', 'PAY-1 2', 'PAY-۱۲\n۱۳', 'پرداخت آذرماه', 'مهرماه و آبان‌ماه', 'فیش حقوقی ۱۲']) {
      expect([cell, read(cell), looksLikePayslipReference(cell)]).toEqual([cell, null, true]);
    }
    for (const cell of ['', '123456', '14050900', 'TRX-12', 'آذرخش', 'چک ۸۸/۱۲', 'فیش ۱۲', 'PAYA 12']) expect([cell, looksLikePayslipReference(cell)]).toEqual([cell, false]);
  });

  it('gives a payslip the month its period ends in', () => {
    expect([payslipMonth('2026-12-21'), payslipMonth('2026-12-22')]).toEqual(['1405/09', '1405/10']);
  });
});
