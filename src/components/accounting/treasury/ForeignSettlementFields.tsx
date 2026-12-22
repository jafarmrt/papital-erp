import { useId } from 'react';
import { DecimalInput } from '../../common/DecimalInput';
import { HelpBadge } from '../../common/HelpBadge';
import { RialEquivalent } from '../../common/RialEquivalent';
import { formatCurrencyLabel, formatPersianPrice } from '../../../utils';
import { foreignSettlementAmount, SETTLEMENT_CURRENCIES } from '../../../lib/treasury/foreignSettlement';

interface ForeignSettlementFieldsProps {
  /** '' while the rials settle rials */
  currency: string;
  rate: number;
  /** the rials typed in the form */
  amount: number;
  isCustomer: boolean;
  onChange: (patch: { settlementCurrency?: string; settlementRate?: number }) => void;
}

const FIELD = 'w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl';
const LABEL = 'flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1';

/**
 * v12: a rial receipt of a customer or payment to a supplier may settle their foreign balance at an agreed rate. The rials
 * go to the account as they are; the party's account and invoices take the units they come to.
 */
export function ForeignSettlementFields({ currency, rate, amount, isCustomer, onChange }: ForeignSettlementFieldsProps) {
  const fieldId = useId();
  const units = foreignSettlementAmount(amount || 0, rate);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
      <div>
        <label htmlFor={`${fieldId}-currency`} className={LABEL}>
          <span>این مبلغ کدام حساب {isCustomer ? 'مشتری' : 'تأمین‌کننده'} را تسویه می‌کند؟</span>
          <HelpBadge text="اگر فاکتور ارزی بوده ولی پول آن ریالی جابه‌جا شده است، ارز فاکتور را انتخاب کنید و نرخ توافقی را بنویسید. بانک به ریال و حساب طرف به همان ارز ثبت می‌شود و تفاوت نرخ به سود یا زیان تسعیر ارز می‌رود." />
        </label>
        <select id={`${fieldId}-currency`} value={currency} onChange={e => onChange({ settlementCurrency: e.target.value })} className={FIELD}>
          <option value="">حساب ریالی</option>
          {SETTLEMENT_CURRENCIES.map(code => <option key={code} value={code}>حساب ارزی ({formatCurrencyLabel(code)})</option>)}
        </select>
      </div>
      {currency && (
        <div>
          <label htmlFor={`${fieldId}-rate`} className={LABEL}>نرخ توافقی (ریال برای هر واحد {formatCurrencyLabel(currency)}) *</label>
          <DecimalInput
            id={`${fieldId}-rate`}
            required
            min={1}
            step="any"
            value={rate || ''}
            onValueChange={v => onChange({ settlementRate: Number(v) || 0 })}
            aria-describedby={`${fieldId}-units`}
            className={`${FIELD} font-mono`}
          />
          <RialEquivalent value={rate || ''} />
          <p id={`${fieldId}-units`} className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
            {units.isPositive() ? <>معادل: <span className="font-bold">{formatPersianPrice(units.toNumber(), currency, 4)}</span></> : 'مقدار ارزی پس از نوشتن مبلغ و نرخ حساب می‌شود.'}
          </p>
        </div>
      )}
    </div>
  );
}
