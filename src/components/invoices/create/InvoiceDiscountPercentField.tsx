import { useId } from 'react';
import { formatPersianNumber } from '../../../utils';
import { INVOICE_DISCOUNT_PERCENT_LABEL } from '../../../lib/transactions/discountPercent';
import { DecimalInput } from '../../common/DecimalInput';
import { INVOICE_LABEL, INVOICE_NUMBER_FIELD } from './invoiceFormStyles';

interface InvoiceDiscountPercentFieldProps {
  value: string;
  onChange: (text: string) => void;
  /** the percent of the customer that fills the field, null when it was written by hand */
  filledBy: number | null;
}

/** v12 evaluation: one percent for every line of the invoice that has no discount of its own */
export function InvoiceDiscountPercentField({ value, onChange, filledBy }: InvoiceDiscountPercentFieldProps) {
  const id = useId();
  return (
    <div className="bg-white p-3 rounded-xl border border-slate-200">
      <label htmlFor={id} className={INVOICE_LABEL}>{INVOICE_DISCOUNT_PERCENT_LABEL}</label>
      <DecimalInput id={id} min="0" max="100" step="any" value={value} onValueChange={onChange} placeholder="بی تخفیف" className={`${INVOICE_NUMBER_FIELD} max-w-40`} />
      <p className="mt-1 text-[11px] text-slate-500">روی هر ردیفی که تخفیف خودش را ندارد می‌نشیند. ردیفی که نباید تخفیف بگیرد را با تخفیف ۰ اضافه کنید.</p>
      {filledBy !== null && (
        <p className="mt-1 text-[11px] text-blue-700">از تخفیف همیشگی این مشتری ({formatPersianNumber(filledBy)}٪) پر شده است و می‌توانید آن را عوض کنید.</p>
      )}
    </div>
  );
}
