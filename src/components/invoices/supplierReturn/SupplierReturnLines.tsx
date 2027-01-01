import type { DocAmountFormat } from '../../../lib/invoices/invoiceListDocuments';
import type { PurchaseReturnSheet } from '../../../lib/documents/purchaseReturn';
import { leftToReturn, returnLineBlock, type ReturnLineDraft } from '../../../lib/documents/purchaseReturnForm';
import { CodeText } from '../../common/CodeText';
import { formatPersianNumber } from '../../../utils';
import { DecimalInput } from '../../common/DecimalInput';

interface SupplierReturnLinesProps {
  sheet: PurchaseReturnSheet;
  lines: ReturnLineDraft[];
  amounts: DocAmountFormat;
  disabled: boolean;
  onChange: (itemId: number, change: Partial<ReturnLineDraft>) => void;
}

const FIELD = 'w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:outline-none focus:border-indigo-400 disabled:opacity-60';

/** The goods of the receipt with what is left of each, a field for what goes back and the warehouse it leaves */
export function SupplierReturnLines({ sheet, lines, amounts, disabled, onChange }: SupplierReturnLinesProps) {
  return (
    <ul className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
      {sheet.goods.map(goods => {
        const own = lines.find(l => l.itemId === goods.itemId);
        if (!own) return null;
        const left = leftToReturn(goods);
        const quantity = (n: number) => `${formatPersianNumber(n, 4)} ${goods.unit}`;
        const closed = !left.isPositive() ? 'همهٔ این کالا برگشته است.' : goods.places.length === 0 ? 'از این کالا در هیچ انباری موجودی نیست.' : null;
        const block = returnLineBlock(goods, own);
        return (
          <li key={goods.itemId} className={`grid gap-3 p-3 text-xs sm:grid-cols-[1.4fr_1fr_1fr] ${own.quantity ? 'bg-amber-50/70' : ''}`}>
            <div className="leading-6">
              <span className="font-bold text-slate-800">{goods.itemName}</span>{' '}
              <span className="text-[11px] text-slate-500"><CodeText value={goods.itemCode} /></span>
              <span className="block text-slate-600">
                {quantity(goods.received)}{!sheet.amountsHidden && `، هر واحد ${amounts.number(goods.unitPrice)} ${amounts.label}`}
                {goods.returned > 0 && `، ${quantity(goods.returned)} قبلاً برگشته`}
              </span>
            </div>
            {closed ? <p className="self-center leading-6 text-slate-500 sm:col-span-2">{closed}</p> : (
              <>
                <div>
                  <label htmlFor={`return-quantity-${goods.itemId}`} className="block mb-1 text-[11px] font-bold text-slate-600">مقدار برگشتی<span className="sr-only"> {goods.itemName}</span></label>
                  <DecimalInput id={`return-quantity-${goods.itemId}`} value={own.quantity} min={0} disabled={disabled} className={`${FIELD} text-left`}
                    onValueChange={value => onChange(goods.itemId, { quantity: value })} />
                  {block && <p role="alert" className="mt-1 text-[11px] font-bold leading-5 text-rose-600">{block}</p>}
                </div>
                <div>
                  <label htmlFor={`return-place-${goods.itemId}`} className="block mb-1 text-[11px] font-bold text-slate-600">از کدام انبار<span className="sr-only"> {goods.itemName}</span></label>
                  <select id={`return-place-${goods.itemId}`} value={own.location} disabled={disabled} className={FIELD}
                    onChange={e => onChange(goods.itemId, { location: e.target.value })}>
                    {goods.places.map(place => <option key={place.code} value={place.code}>{place.name}، {quantity(place.quantity)}</option>)}
                  </select>
                </div>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
