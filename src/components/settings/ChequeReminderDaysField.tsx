import { useId } from 'react';
import { DecimalInput } from '../common/DecimalInput';
import { CHEQUE_REMINDER_DAYS_MAX } from '../../lib/settings/settingValues';

/** Full review fixes, package 11: «یادآوری سررسید چک» in the general settings */
export function ChequeReminderDaysField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium mb-1 text-slate-700">یادآوری سررسید چک (چند روز پیش از آن)</label>
      <DecimalInput
        id={id}
        min="0"
        max={String(CHEQUE_REMINDER_DAYS_MAX)}
        step="1"
        value={value}
        onValueChange={onChange}
        className="w-full border rounded-lg px-3 py-2 font-mono text-left bg-white border-slate-300 text-sm"
        dir="ltr"
      />
      <p className="text-xs text-slate-500 mt-1">
        هر چک باز، دریافتی و پرداختی، این تعداد روز پیش از سررسید و یک بار هم در روز سررسید به دارندگان مجوز دفتر چک یادآوری می‌شود. صفر یعنی فقط همان روز.
      </p>
    </div>
  );
}
