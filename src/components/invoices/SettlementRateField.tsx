import { useId } from 'react';
import { DecimalInput } from '../common/DecimalInput';
import { RialEquivalent } from '../common/RialEquivalent';
import { formatCurrencyLabel } from '../../utils';

interface SettlementRateFieldProps {
  currency: string;
  value: string;
  onChange: (rate: string) => void;
  isPurchase: boolean;
  /** rials move for a foreign document: the rate is the one the two sides agreed */
  agreed?: boolean;
}

/**
 * v12: the day's rate of a receipt or payment on a foreign document. Before, the form did not ask for it and the server took
 * the invoice's own rate, so the bank row was worth other rials than the money that came in and no exchange difference showed.
 */
export function SettlementRateField({ currency, value, onChange, isPurchase, agreed = false }: SettlementRateFieldProps) {
  const fieldId = useId();
  return (
    <div>
      <label htmlFor={`${fieldId}-rate`} className="block text-xs font-bold text-slate-700 mb-1.5">
        {agreed ? 'نرخ توافقی' : `نرخ روز ${isPurchase ? 'پرداخت' : 'دریافت'}`} (ریال برای هر واحد {formatCurrencyLabel(currency)}) <span className="text-rose-500">*</span>
      </label>
      <DecimalInput
        id={`${fieldId}-rate`}
        required
        min={1}
        step="any"
        value={value}
        onValueChange={onChange}
        aria-describedby={`${fieldId}-rate-note`}
        className="w-full px-3 py-2.5 text-xs bg-white border border-slate-300 rounded-xl font-mono"
      />
      <RialEquivalent value={value} />
      <p id={`${fieldId}-rate-note`} className="text-[11px] text-slate-500 mt-1 leading-5">
        {agreed && 'اگر فقط مبلغ ریالی را می‌دانید، آن را بنویسید و «تسویه کل مانده» را بزنید تا نرخ حساب شود. '}
        اگر این نرخ با نرخ فاکتور فرق داشته باشد، تفاوت ریالی آن خودکار به سود یا زیان تسعیر ارز می‌رود و روی حساب طرف نمی‌ماند.
      </p>
    </div>
  );
}
