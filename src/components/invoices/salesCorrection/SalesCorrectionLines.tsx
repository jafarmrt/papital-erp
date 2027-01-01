import type { DocAmountFormat } from '../../../lib/invoices/invoiceListDocuments';
import type { SalesCorrectionSheet } from '../../../lib/documents/salesCorrection';
import type { SalesLineDraft } from '../../../lib/documents/salesCorrectionForm';
import { formatPersianNumber } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import { FinancialAmountInput } from '../../common/FinancialAmountInput';

interface SalesCorrectionLinesProps {
  sheet: SalesCorrectionSheet;
  lines: SalesLineDraft[];
  amounts: DocAmountFormat;
  disabled: boolean;
  onChange: (documentItemId: number, field: 'unitPrice' | 'discount', amount: number) => void;
}

/** v12 request 9: the lines of the invoice with the price now, the price it was issued with, and the fields for the right one */
export function SalesCorrectionLines({ sheet, lines, amounts, disabled, onChange }: SalesCorrectionLinesProps) {
  return (
    <ul className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
      {sheet.lines.map(line => {
        const own = lines.find(l => l.documentItemId === line.documentItemId);
        if (!own) return null;
        const changed = own.unitPrice !== line.unitPrice || own.discount !== line.discount;
        const corrected = line.unitPrice !== line.issuedUnitPrice || line.discount !== line.issuedDiscount;
        const priceText = (price: number, discount: number) => `${amounts.number(price)} ${amounts.label}${discount > 0 ? `، تخفیف ${amounts.number(discount)}` : ''}`;
        const field = (key: 'unitPrice' | 'discount', id: string, label: string) => (
          <div>
            <label htmlFor={id} className="block mb-1 text-[11px] font-bold text-slate-600">{label}<span className="sr-only"> {line.itemName}</span></label>
            <FinancialAmountInput id={id} value={own[key]} currency={sheet.currency} variant="compact" disabled={disabled}
              onChange={amount => onChange(line.documentItemId, key, amount)} />
          </div>
        );
        return (
          <li key={line.documentItemId} className={`grid gap-3 p-3 text-xs sm:grid-cols-[1.4fr_1fr_1fr] ${changed ? 'bg-amber-50/70' : ''}`}>
            <div className="leading-6">
              <span className="font-bold text-slate-800">{line.itemName}</span>{' '}
              <span className="text-[11px] text-slate-500" dir="ltr"><CodeText value={line.itemCode} /></span>
              <span className="block text-slate-600">{formatPersianNumber(line.enteredQuantity ?? line.quantity)} {line.enteredUnit ?? line.unit}{line.enteredUnit && ` (${formatPersianNumber(line.quantity, 4)} ${line.unit})`}، الان هر {line.enteredUnit ?? 'واحد'} {priceText(line.unitPrice, line.discount)}</span>
              {corrected && <span className="block text-[11px] text-slate-500">قیمت اول فاکتور: {priceText(line.issuedUnitPrice, line.issuedDiscount)}</span>}
              {line.returned > 0 && (
                <span className="block text-[11px] font-bold text-amber-800">
                  {formatPersianNumber(line.returned)} {line.unit} از این کالا برگشته است و تفاوت قیمت برای آن حساب نمی‌شود.
                </span>
              )}
            </div>
            {field('unitPrice', `sales-correction-price-${line.documentItemId}`, `قیمت درست هر ${line.enteredUnit ?? 'واحد'}`)}
            {field('discount', `sales-correction-discount-${line.documentItemId}`, `تخفیف درست کل ردیف${own.discountPercent ? ` (${formatPersianNumber(own.discountPercent)}٪)` : ''}`)}
          </li>
        );
      })}
    </ul>
  );
}
