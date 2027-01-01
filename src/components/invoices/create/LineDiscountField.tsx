import { formatCurrencyLabel, formatPersianNumber, formatPersianPrice } from '../../../utils';
import { amountDecimalsOf } from '../../../lib/currencyScale';
import type { LineDiscountKind } from '../../../lib/invoices/invoiceDiscount';
import { isRialCurrency } from '../../../lib/rialDisplay';
import { percentDiscountOf } from '../../../lib/transactions/discountPercent';
import { DecimalInput } from '../../common/DecimalInput';
import { RialEquivalent } from '../../common/RialEquivalent';
import { INVOICE_LABEL, INVOICE_NUMBER_FIELD } from './invoiceFormStyles';

interface LineDiscountFieldProps {
  kind: LineDiscountKind;
  onKindChange: (kind: LineDiscountKind) => void;
  value: number | '';
  onChange: (value: number | '') => void;
  quantity: number | '';
  unitPrice: number | '';
  currency: string;
  /** the percent of the whole invoice, which an empty field takes */
  invoicePercent: number | null;
}

const KINDS: ReadonlyArray<{ kind: LineDiscountKind; label: string }> = [{ kind: 'amount', label: 'مبلغ' }, { kind: 'percent', label: 'درصد' }];

/** v12 evaluation: the discount of the line being added, as an amount or a percent of its price; empty takes that of the invoice */
export function LineDiscountField({ kind, onKindChange, value, onChange, quantity, unitPrice, currency, invoicePercent }: LineDiscountFieldProps) {
  const isPercent = kind === 'percent';
  const showsEquivalent = !isPercent && isRialCurrency(currency);
  const describedBy = showsEquivalent ? 'invoice-line-discount-equivalent' : isPercent ? 'invoice-line-discount-amount' : undefined;
  const amount = isPercent && value !== '' && value <= 100 ? percentDiscountOf(quantity || 0, unitPrice || 0, value, currency) : null;
  return (
    <div>
      <div className="flex flex-wrap items-baseline">
        <label htmlFor="invoice-line-discount" className={INVOICE_LABEL}>تخفیف ردیف ({isPercent ? 'درصد' : formatCurrencyLabel(currency)})</label>
        {showsEquivalent && <RialEquivalent inline id="invoice-line-discount-equivalent" value={value} />}
        {amount?.isPositive() && (
          <span id="invoice-line-discount-amount" className="ms-1 text-[11px] text-slate-500">
            {formatPersianPrice(amount.toNumber(), undefined, amountDecimalsOf(currency))} {formatCurrencyLabel(currency)}
          </span>
        )}
      </div>
      <div className="flex items-start gap-1">
        <div className="flex-1 min-w-0">
          <DecimalInput id="invoice-line-discount" aria-describedby={describedBy} min="0" max={isPercent ? '100' : undefined} step={isPercent ? 'any' : undefined}
            value={value} onValueChange={text => onChange(text ? Number(text) : '')} className={INVOICE_NUMBER_FIELD}
            placeholder={invoicePercent ? `${formatPersianNumber(invoicePercent)}٪ کل` : undefined} />
        </div>
        <select aria-label="نوع تخفیف ردیف" value={kind}
          onChange={e => { onKindChange(e.target.value === 'percent' ? 'percent' : 'amount'); onChange(''); }}
          className="shrink-0 min-h-[38px] border border-slate-200 bg-white rounded-xl text-xs px-1.5 py-2 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500">
          {KINDS.map(k => <option key={k.kind} value={k.kind}>{k.label}</option>)}
        </select>
      </div>
    </div>
  );
}
