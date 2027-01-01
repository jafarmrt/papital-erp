import { useId } from 'react';
import { DecimalInput } from '../common/DecimalInput';
import { PROFORMA_VALID_DAYS_MAX } from '../../lib/settings/settingValues';

/** v12 evaluation: «اعتبار پیش‌فاکتور» in the general settings; empty keeps every new proforma without an end */
export function ProformaValidDaysField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium mb-1 text-slate-700">اعتبار پیش‌فاکتور (روز)</label>
      <DecimalInput
        id={id}
        min="1"
        max={String(PROFORMA_VALID_DAYS_MAX)}
        step="1"
        value={value}
        onValueChange={onChange}
        placeholder="خالی: بی پایان"
        className="w-full border rounded-lg px-3 py-2 font-mono text-left bg-white border-slate-300 text-sm"
        dir="ltr"
      />
      <p className="text-xs text-slate-500 mt-1">
        فرم پیش‌فاکتور تازه «معتبر تا» را این تعداد روز بعد پیشنهاد می‌دهد و فروشنده می‌تواند آن را عوض کند. پس از آن روز، کالای پیش‌فاکتور آزاد می‌شود و به فروشنده خبر می‌رسد. پیش‌فاکتورهای قبلی عوض نمی‌شوند.
      </p>
    </div>
  );
}
