import { useId } from 'react';
import { CalendarClock } from 'lucide-react';
import { PAYMENT_DAYS_LABEL, PAYMENT_DAYS_MAX } from '../../lib/customers/paymentDays';
import { DecimalInput } from '../common/DecimalInput';

/** v12 evaluation: after how many days a sales invoice of this customer is to be paid; empty fills no due day */
export function CustomerPaymentDaysField({ value, onChange }: { value: string; onChange: (days: string) => void }) {
  const id = useId();
  return (
    <div className="space-y-2 bg-slate-50/50 p-4 rounded-xl border border-slate-200">
      <label htmlFor={id} className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
        <CalendarClock size={14} className="text-blue-600" aria-hidden="true" />
        {PAYMENT_DAYS_LABEL}
      </label>
      <DecimalInput id={id} min={0} max={PAYMENT_DAYS_MAX} step={1} value={value} onValueChange={onChange} placeholder="مثلاً ۳۰"
        className="w-full md:w-40 border border-slate-200 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-blue-500 outline-none bg-white font-medium" />
      <p className="text-[11px] text-slate-500 leading-relaxed">
        سررسید فاکتورهای فروش تازهٔ این مشتری با همین تعداد روز پر می‌شود و روی هر فاکتور قابل تغییر است. اگر مهلتی ندارد، خالی بگذارید. فاکتورهای ثبت‌شده تغییر نمی‌کنند.
      </p>
    </div>
  );
}
