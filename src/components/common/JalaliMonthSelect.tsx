import { JALALI_MONTH_NAMES } from '../../utils/calendarDate';
import { toPersianDigits } from '../../utils/persianNumber';

interface JalaliMonthSelectProps {
  year: number;
  /** 1 to 12, or null while no month is chosen (the list then starts with «انتخاب ماه») */
  month: number | null;
  onChange: (year: number, month: number | null) => void;
  className?: string;
  disabled?: boolean;
}

/** A Jalali month and its year. The years on offer move with the chosen one, so any year can be reached. */
export function JalaliMonthSelect({ year, month, onChange, className = 'px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold', disabled }: JalaliMonthSelectProps) {
  return (
    <>
      <select aria-label="سال" value={year} disabled={disabled} onChange={(e) => onChange(Number(e.target.value), month)} className={className}>
        {[year - 1, year, year + 1].map(y => <option key={y} value={y}>{toPersianDigits(String(y))}</option>)}
      </select>
      <select aria-label="ماه" value={month ?? ''} disabled={disabled} onChange={(e) => onChange(year, Number(e.target.value) || null)} className={className}>
        {month === null && <option value="">انتخاب ماه</option>}
        {JALALI_MONTH_NAMES.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
      </select>
    </>
  );
}
