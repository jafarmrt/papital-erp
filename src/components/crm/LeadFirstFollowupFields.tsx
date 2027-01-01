import { useId } from 'react';
import { Clock } from 'lucide-react';
import { isoToJalaliDate } from '../../utils';
import { JalaliDateInput } from '../common/JalaliDateInput';

const FIELD = 'w-full px-2.5 py-1.5 bg-white border border-amber-300 rounded-lg text-xs outline-none focus:border-amber-500 text-slate-800';

interface LeadFirstFollowupFieldsProps {
  date: string;
  task: string;
  onChange: (followup: { nextFollowUpDate?: string; nextFollowUpTask?: string }) => void;
}

/** v12 evaluation: the next follow-up of a new sales file, kept as its first activity (`recordFirstFollowup`) */
export function LeadFirstFollowupFields({ date, task, onChange }: LeadFirstFollowupFieldsProps) {
  const fieldId = useId();
  return (
    <fieldset className="md:col-span-2 p-3 bg-amber-50/80 border border-amber-200 rounded-xl space-y-2">
      <legend className="sr-only">پیگیری بعدی</legend>
      <p className="font-bold text-xs text-amber-900 flex items-center gap-1.5"><Clock size={15} aria-hidden="true" /> پیگیری بعدی (اختیاری)</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${fieldId}-date`} className="block text-[11px] font-semibold text-amber-800 mb-1">تاریخ پیگیری بعدی</label>
          <JalaliDateInput id={`${fieldId}-date`} optional value={date} onChange={iso => onChange({ nextFollowUpDate: isoToJalaliDate(iso) })} className={`${FIELD} font-semibold`} />
        </div>
        <div>
          <label htmlFor={`${fieldId}-task`} className="block text-[11px] font-semibold text-amber-800 mb-1">عنوان کار پیگیری</label>
          <input id={`${fieldId}-task`} type="text" maxLength={500} placeholder="مثلاً: تماس برای نظر خریدار دربارهٔ نمونه‌ها" value={task} onChange={e => onChange({ nextFollowUpTask: e.target.value })} className={FIELD} />
        </div>
      </div>
      <p className="text-[11px] text-amber-800">برای فروشندهٔ مسئول ثبت و یادآوری می‌شود. پروندهٔ بازِ بی تاریخ، در قیف علامت «بی پیگیری» می‌گیرد.</p>
    </fieldset>
  );
}
