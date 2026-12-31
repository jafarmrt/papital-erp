import { useId, useState } from 'react';
import { formatPersianDate, getTodayJalaliDate, isoToJalaliDate } from '../../utils';
import { toLatinDigits } from '../../lib/numericInput';
import { payrollMonthPeriod, wholePayrollMonth } from '../../lib/payroll/payrollMonth';
import { JalaliDateInput } from '../common/JalaliDateInput';
import { JalaliMonthSelect } from '../common/JalaliMonthSelect';

interface PayrollPeriodFieldProps {
  /** Jalali `YYYY/MM/DD`, or empty */
  startDate: string;
  endDate: string;
  onChange: (startDate: string, endDate: string) => void;
}

const DATE_CLASS = 'w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 font-mono outline-none focus:border-emerald-500';

/**
 * v12, request 14: the period of a payslip is a Jalali month, from its first to its last day; «بازهٔ دلخواه» keeps the two
 * dates for a part of a month. No date is ever filled in by opening its calendar: before, opening an empty date put today in it.
 */
export function PayrollPeriodField({ startDate, endDate, onChange }: PayrollPeriodFieldProps) {
  const fieldId = useId();
  const whole = wholePayrollMonth(startDate, endDate);
  const [isCustom, setIsCustom] = useState(() => Boolean(startDate || endDate) && !whole);
  // the year on the list while no month is chosen
  const [idleYear, setIdleYear] = useState(() => whole?.year ?? Number(toLatinDigits(getTodayJalaliDate()).slice(0, 4)));

  const pickMonth = (year: number, month: number | null) => {
    setIdleYear(year);
    const period = month === null ? null : payrollMonthPeriod(year, month);
    if (period) onChange(period.startDate, period.endDate);
  };
  const setCustom = (custom: boolean) => {
    setIsCustom(custom);
    // a part of a month is not a month: the user picks one
    if (!custom && !whole) {
      if (startDate) setIdleYear(Number(startDate.slice(0, 4)));
      onChange('', '');
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-700">{isCustom ? 'بازهٔ فیش *' : 'ماه فیش *'}</span>
        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 cursor-pointer">
          <input type="checkbox" checked={isCustom} onChange={(e) => setCustom(e.target.checked)} className="w-4 h-4 accent-emerald-600" />
          <span>بازهٔ دلخواه (بخشی از ماه)</span>
        </label>
      </div>
      {isCustom ? (
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor={`${fieldId}-start`} className="block text-xs font-bold text-slate-700 mb-1">از تاریخ *</label>
            <JalaliDateInput id={`${fieldId}-start`} value={startDate} onChange={iso => onChange(isoToJalaliDate(iso), endDate)} optional
              placeholder="انتخاب تاریخ شروع" className={DATE_CLASS} />
          </div>
          <div>
            <label htmlFor={`${fieldId}-end`} className="block text-xs font-bold text-slate-700 mb-1">تا تاریخ *</label>
            <JalaliDateInput id={`${fieldId}-end`} value={endDate} onChange={iso => onChange(startDate, isoToJalaliDate(iso))} optional
              placeholder="انتخاب تاریخ پایان" className={DATE_CLASS} />
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <JalaliMonthSelect year={whole?.year ?? idleYear} month={whole?.month ?? null} onChange={pickMonth} />
          {whole && <span className="text-[11px] font-bold text-slate-500">{`از ${formatPersianDate(startDate)} تا ${formatPersianDate(endDate)}`}</span>}
        </div>
      )}
    </div>
  );
}
