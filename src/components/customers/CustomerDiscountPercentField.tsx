import { useId } from 'react';
import { Percent } from 'lucide-react';
import { CUSTOMER_DISCOUNT_PERCENT_LABEL } from '../../lib/transactions/discountPercent';
import { DecimalInput } from '../common/DecimalInput';

/** v12 evaluation: the percent discount the new sales invoices of this customer start with; empty proposes none */
export function CustomerDiscountPercentField({ value, onChange }: { value: string; onChange: (percent: string) => void }) {
  const id = useId();
  return (
    <div className="space-y-2 bg-slate-50/50 p-4 rounded-xl border border-slate-200">
      <label htmlFor={id} className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
        <Percent size={14} className="text-blue-600" aria-hidden="true" />
        {CUSTOMER_DISCOUNT_PERCENT_LABEL}
      </label>
      <DecimalInput id={id} min={0} max={100} step="any" value={value} onValueChange={onChange} placeholder="مثلاً ۵"
        className="w-full md:w-40 border border-slate-200 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-blue-500 outline-none bg-white font-medium" />
      <p className="text-[11px] text-slate-500 leading-relaxed">
        «تخفیف کل فاکتور» در فاکتورهای فروش تازهٔ این مشتری یا همکار با همین درصد پر می‌شود و روی هر فاکتور قابل تغییر است. اگر تخفیف همیشگی ندارد، خالی بگذارید. فاکتورهای ثبت‌شده تغییر نمی‌کنند.
      </p>
    </div>
  );
}
