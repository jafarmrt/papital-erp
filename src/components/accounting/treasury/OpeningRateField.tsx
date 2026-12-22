import { useId } from 'react';
import { DecimalInput } from '../../common/DecimalInput';
import { RialEquivalent } from '../../common/RialEquivalent';
import { useShownRial } from '../../../contexts/RialDisplayContext';
import { fin } from '../../../lib/financialDecimal';
import { isForeignTreasuryCurrency, isOpeningRate } from '../../../lib/treasury/openingRate';
import { sameTreasuryCurrency } from '../../../lib/treasury/treasuryCurrency';
import { formatCurrencyLabel } from '../../../utils';
import type { BankAccount } from '../../../types';

interface OpeningRateFieldProps {
  currency: string;
  initialBalance: number;
  value: number;
  onChange: (rate: number) => void;
  error: string;
  required: boolean;
  /** the stored account in an edit; its vouchers decide what a new rate does */
  editingBank: BankAccount | null;
}

/**
 * v12: «نرخ روز آغاز» of a foreign account in the account form, with what saving it does: a new account or a draft opening
 * voucher takes the rate, an approved one gets a draft adjustment voucher. The change is shown in rials before saving.
 */
export function OpeningRateField({ currency, initialBalance, value, onChange, error, required, editingBank }: OpeningRateFieldProps) {
  const fieldId = useId();
  const rial = useShownRial();
  if (!isForeignTreasuryCurrency(currency)) return null;

  const hasRate = isOpeningRate(value);
  const nextValue = hasRate ? fin(initialBalance || 0).multiply(value).round(0) : null;
  // a new rate moves what the approved vouchers hold; the same rate, or one still waiting as a draft, writes nothing new
  // (vouchers in the currency the account had before stay as they are)
  const approved = hasRate && value !== (editingBank?.openingExchangeRate || 0) && sameTreasuryCurrency(currency, editingBank?.currency)
    ? editingBank?.openingApproved ?? null : null;
  const corrected = approved ? fin(approved.amount).multiply(value).round(0) : null;
  const corrects = approved !== null && corrected !== null
    && (!corrected.equals(approved.rial) || (approved.amount === 0 && approved.rates.some(rate => rate !== value)));

  return (
    <div>
      <label htmlFor={`${fieldId}-rate`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
        نرخ روز آغاز (ریال برای هر واحد {formatCurrencyLabel(currency)}){required && <span className="text-rose-500 mr-1">*</span>}
      </label>
      <DecimalInput
        id={`${fieldId}-rate`}
        min={0}
        step="any"
        value={value || ''}
        onValueChange={v => onChange(Number(v) || 0)}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${error ? `${fieldId}-rate-error ` : ''}${fieldId}-rate-note`}
        className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl font-mono"
      />
      <RialEquivalent value={value || ''} />
      {error && <p id={`${fieldId}-rate-error`} role="alert" className="text-xs font-bold text-rose-600 dark:text-rose-400 mt-1">{error}</p>}
      <p id={`${fieldId}-rate-note`} className="text-[11px] text-slate-500 mt-1 leading-5">
        {nextValue && Number(initialBalance) !== 0
          ? <>موجودی اولیه با این نرخ {rial.amount(nextValue.toNumber())} می‌ارزد و سند آن با همین نرخ ثبت می‌شود.</>
          : 'موجودی اولیهٔ حساب ارزی با نرخ روز آغاز به ریال ثبت می‌شود.'}
      </p>
      {corrects && approved && corrected && (
        <p data-testid="opening-rate-correction" className="text-[11px] font-bold text-amber-700 dark:text-amber-300 mt-1 leading-5">
          سند افتتاحیهٔ این حساب تأیید شده و ارزش آن در دفتر {rial.amount(approved.rial)} است. با ذخیره، سند اصلاحی پیش‌نویس ساخته می‌شود (برای هر روزی که موجودی اولیه تغییر کرده، یک سند) و پس از تأیید حسابدار این ارزش {rial.amount(corrected.toNumber())} می‌شود؛ موجودی ارزی تغییر نمی‌کند.
        </p>
      )}
    </div>
  );
}
