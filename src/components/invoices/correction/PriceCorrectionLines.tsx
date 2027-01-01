import type { DocAmountFormat } from '../../../lib/invoices/invoiceListDocuments';
import { mayBeDonated, type CorrectionLineDraft } from '../../../lib/documents/priceCorrectionForm';
import type { PurchaseCorrectionSheet } from '../../../lib/documents/purchaseCorrection';
import { formatPersianNumber } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import { FinancialAmountInput } from '../../common/FinancialAmountInput';

interface PriceCorrectionLinesProps {
  sheet: PurchaseCorrectionSheet;
  lines: CorrectionLineDraft[];
  amounts: DocAmountFormat;
  disabled: boolean;
  onChange: (documentItemId: number, change: Partial<CorrectionLineDraft>) => void;
}

/** The lines of the receipt with the price now and a field for the right one; of a stock count, the found goods and their cost */
export function PriceCorrectionLines({ sheet, lines, amounts, disabled, onChange }: PriceCorrectionLinesProps) {
  return (
    <ul className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
      {sheet.lines.map(line => {
        const own = lines.find(l => l.documentItemId === line.documentItemId);
        if (!own) return null;
        const changed = own.donated !== line.donated || (!own.donated && (own.unitPrice !== line.unitPrice || own.discount !== line.discount));
        const field = (key: 'unitPrice' | 'discount', id: string, label: string) => (
          <div>
            <label htmlFor={id} className="block mb-1 text-[11px] font-bold text-slate-600">{label}<span className="sr-only"> {line.itemName}</span></label>
            <FinancialAmountInput id={id} value={own.donated ? 0 : own[key]} currency={sheet.currency} variant="compact" disabled={disabled || own.donated}
              onChange={amount => onChange(line.documentItemId, { [key]: amount })} />
          </div>
        );
        return (
          <li key={line.documentItemId} className={`grid gap-3 p-3 text-xs sm:grid-cols-[1.4fr_1fr_1fr] ${changed ? 'bg-amber-50/70' : ''}`}>
            <div className="leading-6">
              <span className="font-bold text-slate-800">{line.itemName}</span>{' '}
              <span className="text-[11px] text-slate-600" dir="ltr"><CodeText value={line.itemCode} /></span>
              <span className="block text-slate-600">
                {formatPersianNumber(line.enteredQuantity ?? line.quantity)} {line.enteredUnit ?? line.unit}{line.enteredUnit && ` (${formatPersianNumber(line.quantity, 4)} ${line.unit})`}، {line.donated ? 'کالای اهدایی' : `الان هر ${line.enteredUnit ?? 'واحد'} ${amounts.number(line.unitPrice)} ${amounts.label}`}
                {line.discount > 0 && `، تخفیف ${amounts.number(line.discount)}`}
              </span>
              {!sheet.isCount && mayBeDonated(line) && (
                <label className="mt-1 flex items-center gap-1.5 text-[11px] font-bold text-amber-900 cursor-pointer">
                  <input type="checkbox" checked={own.donated} disabled={disabled} className="w-3.5 h-3.5" onChange={e => onChange(line.documentItemId, { donated: e.target.checked })} />
                  واقعاً رایگان بوده
                </label>
              )}
            </div>
            {field('unitPrice', `correction-price-${line.documentItemId}`, sheet.isCount ? 'بهای هر واحد' : `قیمت درست هر ${line.enteredUnit ?? 'واحد'}`)}
            {!sheet.isCount && field('discount', `correction-discount-${line.documentItemId}`, 'تخفیف درست کل ردیف')}
          </li>
        );
      })}
    </ul>
  );
}
