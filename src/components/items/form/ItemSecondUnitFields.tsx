import React, { useId } from 'react';
import { DecimalInput } from '../../common/DecimalInput';
import { ratioText } from '../../../lib/units/secondUnit';
import { knownRatio } from './secondUnitForm';
import type { ItemFormData } from './types';

interface ItemSecondUnitFieldsProps {
  form: ItemFormData;
  setForm: React.Dispatch<React.SetStateAction<ItemFormData>>;
}

const boxCls = 'w-full border border-slate-300/80 rounded-xl px-3 py-2 text-sm bg-white outline-none focus:ring-2 focus:ring-blue-500';

/** v12 (request 7): a second unit for writing quantities («بسته» beside «عدد»); both fields may stay empty */
export function ItemSecondUnitFields({ form, setForm }: ItemSecondUnitFieldsProps) {
  const fieldId = useId();
  const [main, second] = [form.unit.trim() || 'واحد اصلی', form.second_unit.trim()];
  const known = knownRatio(form);
  return (
    <>
      <div>
        <label htmlFor={`${fieldId}-second-unit`} className="block text-xs font-bold text-slate-700 mb-1">واحد دوم (اختیاری)</label>
        <input
          id={`${fieldId}-second-unit`}
          type="text"
          placeholder="بسته، دانه، گرم..."
          value={form.second_unit}
          onChange={e => setForm(prev => ({ ...prev, second_unit: e.target.value }))}
          className={boxCls}
        />
      </div>
      <div>
        {second && known === null && (
          <>
            <label htmlFor={`${fieldId}-second-unit-count`} className="block text-xs font-bold text-slate-700 mb-1">نسبت دو واحد</label>
            <div className="flex items-center gap-1.5">
              <select
                aria-label="کدام واحد بزرگ‌تر است"
                value={form.main_unit_larger ? 'main' : 'second'}
                onChange={e => setForm(prev => ({ ...prev, main_unit_larger: e.target.value === 'main' }))}
                className="min-w-0 flex-1 border border-slate-300/80 rounded-xl px-1.5 py-2 text-xs bg-white outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="main">هر {main} چند {second}</option>
                <option value="second">هر {second} چند {main}</option>
              </select>
              <div className="w-24 shrink-0">
                <DecimalInput
                  id={`${fieldId}-second-unit-count`}
                  min="0"
                  step="any"
                  value={form.second_unit_count}
                  onValueChange={v => setForm(prev => ({ ...prev, second_unit_count: v }))}
                  className={`${boxCls} text-left font-mono`}
                  dir="ltr"
                  placeholder="۱۲"
                />
              </div>
            </div>
          </>
        )}
        {second && known !== null && <p className="text-xs text-slate-600 pt-7">{ratioText(main, { unit: second, ratio: String(known) })}</p>}
      </div>
      <p className="col-span-2 -mt-2 text-[10px] text-slate-400 leading-relaxed">
        با واحد دوم، مقدار رسید، حواله، انتقال و شمارش را می‌توانید با هر کدام از دو واحد بنویسید. موجودی و گزارش‌ها با واحد اصلی می‌مانند و تغییر نسبت فقط بر سندهای بعدی اثر دارد.
      </p>
    </>
  );
}
