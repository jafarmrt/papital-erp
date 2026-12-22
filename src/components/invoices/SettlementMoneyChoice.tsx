import { useId } from 'react';
import { formatCurrencyLabel } from '../../utils';

interface SettlementMoneyChoiceProps {
  currency: string;
  paysRial: boolean;
  onChange: (paysRial: boolean) => void;
  isPurchase: boolean;
  /** a document without a party from the list has no foreign balance to settle with rials */
  hasParty: boolean;
}

/**
 * v12: which money moved for a foreign document: its own currency, or rials at an agreed rate. The accounts listed, the
 * amount field and the rate follow this choice.
 */
export function SettlementMoneyChoice({ currency, paysRial, onChange, isPurchase, hasParty }: SettlementMoneyChoiceProps) {
  const id = useId();
  const choices = [{ rial: false, label: formatCurrencyLabel(currency) }, { rial: true, label: 'ریال' }];
  return (
    <div>
      <span id={`${id}-label`} className="block text-xs font-bold text-slate-700 mb-1.5">
        {isPurchase ? 'پولی که پرداخت شد' : 'پولی که دریافت شد'}
      </span>
      <div role="radiogroup" aria-labelledby={`${id}-label`} className="grid grid-cols-2 gap-2">
        {choices.map(({ rial, label }) => (
          <button
            key={label}
            type="button"
            role="radio"
            aria-checked={paysRial === rial}
            aria-describedby={rial && !hasParty ? `${id}-note` : undefined}
            disabled={rial && !hasParty}
            onClick={() => onChange(rial)}
            className={`p-2.5 rounded-xl border text-xs font-bold transition-all disabled:opacity-50 ${
              paysRial === rial
                ? 'border-emerald-500 bg-emerald-50/50 text-emerald-800 shadow-sm ring-1 ring-emerald-500'
                : 'border-slate-200 hover:border-slate-300 bg-white text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {!hasParty && (
        <p id={`${id}-note`} className="text-[11px] text-slate-500 mt-1 leading-5">
          طرف این فاکتور از فهرست طرف حساب‌ها انتخاب نشده است؛ تسویهٔ ریالی فقط برای طرف حساب ثبت‌شده است.
        </p>
      )}
    </div>
  );
}
