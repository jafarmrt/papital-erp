import { useId } from 'react';
import { CalendarPlus, Pencil, Trash2 } from 'lucide-react';
import { isoToJalaliDate, toPersianDigits } from '../../utils';
import { DecimalInput } from '../common/DecimalInput';
import { JalaliDateInput } from '../common/JalaliDateInput';
import { RialEquivalent } from '../common/RialEquivalent';
import { useShownRial } from '../../contexts/RialDisplayContext';
import { SALARY_TYPES, SALARY_TYPE_LABELS, salaryTypeOf } from '../../lib/personnel/salaryType';
import { FIXED_SALARY_FORM_TYPES, withNewSalaryRow, type SalaryTermRow } from '../../lib/payroll/salaryTermRows';

const FIELD_CLASS = 'w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-blue-500';
const LABEL_CLASS = 'block text-xs font-bold text-slate-700 mb-1';

const typeHint = (salaryType: string): string => {
  if (salaryType === 'monthly_fixed') return 'فقط حقوق ماهانه ثابت می‌گیرد؛ فیش او ردیف کارکرد کارمزدی ندارد.';
  if (salaryType === 'mixed') return 'فیش = حقوق ماهانه ثابت + جمع کارکرد کارمزدی همان دوره (دو ردیف جدا در فیش).';
  return 'فیش فقط از نرخ عناوین کاری و کارکرد ثبت‌شده حساب می‌شود؛ حقوق پایه ثابت ندارد.';
};

const startLabel = (row: SalaryTermRow): string => {
  if (row.first) return 'از آغاز همکاری';
  return row.effectiveFrom ? `از ${toPersianDigits(isoToJalaliDate(row.effectiveFrom))}` : 'تغییر تازه';
};

/**
 * v12 (full review fixes, package 2): the salaries of a personnel by their start day. A raise is a new row with its day, so the
 * payslips of earlier months keep the salary of those months; a stored salary changes only through «اصلاح». `rows` null = the
 * server did not send the salary to this user, and the form then sends none.
 */
export function PersonnelSalaryTerms({ rows, onChange }: { rows: SalaryTermRow[] | null; onChange: (rows: SalaryTermRow[]) => void }) {
  if (rows === null) {
    return <p className="md:col-span-3 text-[11px] text-slate-500">حقوق و پوشش بیمه، مالیات و عیدی این شخص را فقط کاربرانی که به فیش‌های حقوق دسترسی دارند می‌بینند و تغییر می‌دهند.</p>;
  }
  const change = (key: number, part: Partial<SalaryTermRow>) => onChange(rows.map(row => (row.key === key ? { ...row, ...part } : row)));
  return (
    <div className="md:col-span-3 space-y-2 border border-slate-200 rounded-2xl p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-black text-slate-800">حقوق</span>
        <button
          type="button"
          onClick={() => onChange(withNewSalaryRow(rows))}
          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
        >
          <CalendarPlus size={14} aria-hidden="true" />
          تغییر حقوق از تاریخ
        </button>
      </div>
      <p className="text-[11px] text-slate-500 leading-5">
        فیش هر ماه با حقوق همان ماه حساب می‌شود. برای افزایش حقوق «تغییر حقوق از تاریخ» را بزنید و روز شروع حقوق تازه را وارد کنید تا حقوق ماه‌های پیش از آن بماند؛ «اصلاح» فقط برای حقوقی است که اشتباه وارد شده.
      </p>
      <ul className="space-y-2">
        {rows.map(row => (
          <li key={row.key}>
            {row.open
              ? <SalaryRowFields row={row} onChange={part => change(row.key, part)} onRemove={row.first ? undefined : () => onChange(rows.filter(r => r.key !== row.key))} />
              : <SalaryRowSummary row={row} onOpen={() => change(row.key, { open: true })} onRemove={row.first ? undefined : () => onChange(rows.filter(r => r.key !== row.key))} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SalaryRowSummary({ row, onOpen, onRemove }: { row: SalaryTermRow; onOpen: () => void; onRemove?: () => void }) {
  const rial = useShownRial();
  const fixed = FIXED_SALARY_FORM_TYPES.includes(row.salaryType);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-slate-50 rounded-xl px-3 py-2 text-xs text-slate-700">
      <span className="font-black text-slate-800">{startLabel(row)}</span>
      <span>{SALARY_TYPE_LABELS[salaryTypeOf(row.salaryType)]}</span>
      {fixed && <span className="font-bold text-slate-800">{rial.amount(row.monthlySalary || 0)}</span>}
      <span className="ms-auto flex items-center gap-1">
        <button type="button" onClick={onOpen} aria-label={`اصلاح حقوق ${startLabel(row)}`} className="px-2 py-1 rounded-lg text-blue-700 hover:bg-blue-50 font-bold flex items-center gap-1">
          <Pencil size={12} aria-hidden="true" /> اصلاح
        </button>
        {onRemove && <RemoveButton row={row} onRemove={onRemove} />}
      </span>
    </div>
  );
}

function RemoveButton({ row, onRemove }: { row: SalaryTermRow; onRemove: () => void }) {
  return (
    <button type="button" onClick={onRemove} aria-label={`حذف حقوق ${startLabel(row)}`} className="px-2 py-1 rounded-lg text-red-700 hover:bg-red-50 text-xs font-bold flex items-center gap-1">
      <Trash2 size={12} aria-hidden="true" /> حذف
    </button>
  );
}

function SalaryRowFields({ row, onChange, onRemove }: { row: SalaryTermRow; onChange: (part: Partial<SalaryTermRow>) => void; onRemove?: () => void }) {
  const fieldId = useId();
  const fixed = FIXED_SALARY_FORM_TYPES.includes(row.salaryType);
  return (
    <fieldset className="border border-slate-200 rounded-xl p-3">
      <legend className="px-1 text-xs font-black text-slate-800">{startLabel(row)}</legend>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
        {!row.first && (
          <div>
            <label htmlFor={`${fieldId}-from`} className={LABEL_CLASS}>تاریخ شروع این حقوق</label>
            <JalaliDateInput
              id={`${fieldId}-from`}
              value={row.effectiveFrom}
              onChange={iso => onChange({ effectiveFrom: iso })}
              placeholder="روز شروع حقوق تازه"
              className={FIELD_CLASS}
            />
          </div>
        )}
        <div>
          <label htmlFor={`${fieldId}-type`} className={LABEL_CLASS}>مدل حقوق</label>
          <select id={`${fieldId}-type`} value={salaryTypeOf(row.salaryType)} onChange={e => onChange({ salaryType: e.target.value })} className={FIELD_CLASS}>
            {/* OBS-R2-55: «تعیین‌نشده» is offered only while it is the stored value */}
            {SALARY_TYPES.filter(t => t !== 'none' || salaryTypeOf(row.salaryType) === 'none').map(t => (
              <option key={t} value={t}>{SALARY_TYPE_LABELS[t]}</option>
            ))}
          </select>
          <p className="text-[10px] text-slate-500 mt-1 leading-5">{typeHint(row.salaryType)}</p>
        </div>
        {fixed && (
          <div>
            <label htmlFor={`${fieldId}-amount`} className={LABEL_CLASS}>مبلغ حقوق ماهانه (ریال)</label>
            <DecimalInput
              id={`${fieldId}-amount`}
              min="0"
              step="any"
              placeholder="مثال: ۳۰٬۰۰۰٬۰۰۰"
              value={row.monthlySalary}
              onValueChange={v => onChange({ monthlySalary: v })}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-left outline-none focus:border-blue-500"
              dir="ltr"
            />
            <RialEquivalent value={row.monthlySalary} />
          </div>
        )}
      </div>
      {row.stored && (
        <p className="mt-2 text-[11px] text-amber-700 leading-5">این اصلاح حقوق همه روزهای همین ردیف را عوض می‌کند. اگر حقوق از یک روز به بعد عوض شده، این ردیف را دست نزنید و «تغییر حقوق از تاریخ» را بزنید.</p>
      )}
      {onRemove && <div className="mt-2 flex justify-end"><RemoveButton row={row} onRemove={onRemove} /></div>}
    </fieldset>
  );
}
