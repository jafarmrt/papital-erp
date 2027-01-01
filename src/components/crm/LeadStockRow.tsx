import { useState } from 'react';
import { Building2, Copy, Plus } from 'lucide-react';
import { toast } from 'react-hot-toast';
import type { Item } from '../../types';
import type { WarehouseItem } from '../../hooks/queries/useSettingsQueries';
import type { LeadPick } from '../../lib/crm/leadPicks';
import { codeInText, formatPersianNumber } from '../../utils';
import { copyToClipboard } from '../../utils/clipboard';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { CodeText } from '../common/CodeText';
import { DecimalInput, refuseInvalidDecimalInputs } from '../common/DecimalInput';

/** The sale price of one good as the tab knows it; «hidden» for who may not see prices */
export type StockRowPrice = { state: 'hidden' | 'reading' | 'failed' | 'none' } | { state: 'known'; price: number; currency: string };

const PRICE_TEXT = { reading: 'در حال خواندن قیمت…', failed: 'قیمت خوانده نشد', none: 'قیمتی در این فهرست ندارد' };

interface LeadStockRowProps {
  item: Item;
  warehouses: WarehouseItem[];
  price: StockRowPrice;
  picked: LeadPick | undefined;
  /** only for a file that may still take a proforma */
  onPick?: (pick: LeadPick) => void;
}

/** One good in the stock tab of a sales file: its stock in each warehouse, its sale price and, for a proforma, its quantity */
export function LeadStockRow({ item, warehouses, price, picked, onPick }: LeadStockRowProps) {
  const rial = useRialDisplay();
  const [quantity, setQuantity] = useState(picked ? String(picked.quantity) : '');
  const currentStock = item.current_stock ?? 0;
  const itemStocks = item.stocks || {};
  const unit = item.unit || 'عدد';
  const pick = (button: HTMLElement) => {
    if (!onPick || refuseInvalidDecimalInputs(button)) return;
    if (!(Number(quantity) > 0)) {
      toast.error('تعداد را بنویسید (بیشتر از صفر).');
      return;
    }
    onPick({
      itemId: Number(item.id), code: item.code, name: item.name, unit, quantity: Number(quantity),
      ...(price.state === 'known' ? { price: price.price, currency: price.currency } : { price: null, currency: '' }),
    });
  };
  const copyCode = () => {
    void copyToClipboard(`${item.code} - ${item.name}`).then(ok => {
      if (ok) toast.success(`کد و نام کالا کپی شد: ${codeInText(item.code)}`);
      else toast.error('کپی در کلیپ‌بورد ممکن نشد');
    });
  };

  return (
    <li data-stock-item={item.id} data-decimal-scope className="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs hover:border-blue-300 transition-all space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h5 className="font-bold text-xs text-slate-900">{item.name}</h5>
          <span className="text-[10px] text-slate-500 flex flex-wrap items-center gap-x-2 mt-0.5">
            <button type="button" onClick={copyCode} title="کپی کد و نام کالا" className="inline-flex items-center gap-1 font-mono font-bold text-slate-700 hover:text-blue-700 cursor-pointer">
              <CodeText value={item.code} /> <Copy size={11} aria-hidden="true" />
            </button>
            {item.category && <span>دسته: {item.category}</span>}
          </span>
        </div>
        <div className="text-left shrink-0">
          <span className="text-[10px] text-slate-500 block">موجودی کل:</span>
          <span className={`font-black text-xs ${currentStock > 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{formatPersianNumber(currentStock)} {unit}</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
        {warehouses.map((wh) => {
          const stockInWh = itemStocks[wh.code] ?? 0;
          return (
            <span key={wh.code} className={`px-2 py-0.5 rounded-md text-[10px] font-semibold flex items-center gap-1 ${stockInWh > 0 ? 'bg-slate-100 text-slate-800' : 'bg-slate-50 text-slate-500'}`}>
              <Building2 size={10} className="text-slate-400" />
              {wh.name}: {formatPersianNumber(stockInWh)}
            </span>
          );
        })}
      </div>

      {(price.state !== 'hidden' || onPick) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          {price.state === 'known'
            ? <span className="text-xs font-black text-slate-900" data-stock-price>{rial.money(price.price, price.currency)}</span>
            : <span className="text-[11px] text-slate-500">{price.state === 'hidden' ? '' : PRICE_TEXT[price.state]}</span>}
          {onPick && (
            <span className="flex items-center gap-1.5">
              <DecimalInput
                value={quantity}
                onValueChange={setQuantity}
                min="0"
                placeholder="تعداد"
                aria-label={`تعداد ${item.name}`}
                className="w-20 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:border-blue-500"
              />
              <button
                type="button"
                disabled={price.state === 'reading'}
                onClick={(e) => pick(e.currentTarget)}
                className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${picked ? 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200' : 'bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100'}`}
              >
                <Plus size={13} aria-hidden="true" /> {picked ? 'تغییر در پیش‌فاکتور' : 'افزودن به پیش‌فاکتور'}
              </button>
            </span>
          )}
        </div>
      )}
    </li>
  );
}
