import { Lock, AlertTriangle, Trash2, Package, ShoppingCart, Edit3 } from 'lucide-react';
import { formatCurrencyLabel, formatPersianNumber, formatPersianPrice } from '../../utils';
import { CodeText } from '../common/CodeText';
import { Item } from '../../types';
import { STOCK_OUT_EMPTY_HINT, STOCK_VOUCHER_DRAFT_NOTE, stockInLabels } from '../../lib/documents/stockInLabels';
import { RESERVATIONS_NOT_READ } from '../../lib/readState';
import { DecimalInput } from '../common/DecimalInput';
import { MainQuantityNote, UnitChoice } from '../common/UnitChoice';
import { RialEquivalent } from '../common/RialEquivalent';
import { isRialCurrency } from '../../lib/rialDisplay';

export interface DocItemRow {
  item: Item;
  /** as typed, in `enteredUnit` */
  quantity: number;
  unitPrice: number;
  /** v12 (request 7): the second unit of the item, when the quantity and the price are typed in it */
  enteredUnit?: string;
}

interface DocItemsTableProps {
  docItems: DocItemRow[];
  actionType: 'in' | 'out';
  currencyLabel: string;
  totalSum: number;
  getItemReservationSummary: (it: Item) => {
    reservedForSelectedProject: number;
    reservedForOtherProjects: number;
    maxAllowedForExit?: number;
    locationStock?: number;
    matchingReservations?: any[];
  };
  onUpdateItemQty: (index: number, newQty: number) => void;
  onUpdateItemPrice: (index: number, newPrice: number) => void;
  /** absent where the lines are always in the main unit */
  onUpdateItemUnit?: (index: number, enteredUnit: string) => void;
  onRemove: (itemId: number) => void;
  onEditItem?: (item: Item) => void;
  canEditItem?: boolean;
  /** v9.0.273 (TD-788): قیمت برگشتِ دارای فاکتور مرجع قیمت خالص همان فاکتور است و ویرایش نمی‌شود */
  priceLocked?: boolean;
  /** v10.0.241 (TD-1205): نوع سند ورودی؛ برگشت از فروش برچسب مشتری و قیمت فروش می‌گیرد */
  docType?: string;
  /** false while the reserved goods are not read, so no row is called free stock */
  reservationsKnown?: boolean;
}

/**
 * V9 Phase 5.2: جدول اقلام سند انبار با وضعیت تخصیص رزرو و خلاصه رسید خرید —
 * استخراج‌شده از DocumentsPage.
 */
export function DocItemsTable({
  docItems,
  actionType,
  currencyLabel,
  totalSum,
  getItemReservationSummary,
  onUpdateItemQty,
  onUpdateItemPrice,
  onUpdateItemUnit,
  onRemove,
  onEditItem,
  canEditItem = false,
  priceLocked = false,
  docType,
  reservationsKnown = true
}: DocItemsTableProps) {
  const labels = stockInLabels(docType);
  if (docItems.length === 0) {
    return (
      <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-2xl space-y-2">
        <Package className="w-8 h-8 text-slate-400 mx-auto" />
        <p className="text-xs font-bold text-slate-600">هنوز هیچ کالایی به جدول اقلام این سند اضافه نشده است.</p>
        <p className="text-[11px] text-slate-500">{actionType === 'out' ? STOCK_OUT_EMPTY_HINT : labels.emptyHint}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
        <table className="w-full text-sm text-right">
          <thead className="bg-slate-900 text-white border-b border-slate-800 font-bold text-xs">
            <tr>
              <th className="p-3 text-center">#</th>
              <th className="p-3">کد کالا</th>
              <th className="p-3">نام و تصویر کالا</th>
              <th className="p-3 text-center">تعداد / مقدار سند</th>
              {actionType === 'in' && (
                <>
                  <th className="p-3 text-center">{labels.unitPrice}</th>
                  <th className="p-3 text-center">مبلغ کل ردیف ({formatCurrencyLabel(currencyLabel)})</th>
                </>
              )}
              {actionType === 'out' && <th className="p-3 text-center">وضعیت تخصیص رزرو</th>}
              <th className="p-3 text-center">حذف</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {docItems.map((d, i) => {
              const resSummary = getItemReservationSummary(d.item);
              const lineTotal = d.quantity * (d.unitPrice || 0);

              return (
                <tr key={i} className="hover:bg-slate-50/80 transition-colors">
                  <td className="p-3 text-center font-bold text-slate-500">{formatPersianNumber(i + 1)}</td>
                  <td className="p-3 font-mono font-bold text-blue-900"><CodeText value={d.item.code} /></td>
                  <td className="p-3 font-bold text-slate-900">
                    <div className="flex items-center gap-2.5">
                      <div 
                        onClick={() => canEditItem && onEditItem && onEditItem(d.item)}
                        className={`w-9 h-9 rounded-lg border border-slate-200 overflow-hidden bg-slate-100 flex items-center justify-center shrink-0 ${canEditItem && onEditItem ? 'cursor-pointer hover:ring-2 hover:ring-blue-400' : ''}`}
                        title={canEditItem && onEditItem ? 'کلیک جهت مشاهده یا ویرایش کالا و تصویر' : undefined}
                      >
                        {d.item.thumbnail || d.item.image ? (
                          <img 
                            src={d.item.thumbnail || d.item.image} 
                            alt={d.item.name} 
                            className="w-full h-full object-cover" 
                            referrerPolicy="no-referrer" 
                          />
                        ) : (
                          <Package size={16} className="text-slate-400" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-900 truncate">{d.item.name}</span>
                          {canEditItem && onEditItem && (
                            <button
                              type="button"
                              onClick={() => onEditItem(d.item)}
                              className="text-slate-400 hover:text-blue-600 p-0.5 rounded transition-colors"
                              title="ویرایش مشخصات یا افزودن/تغییر تصویر کالا"
                            >
                              <Edit3 size={13} />
                            </button>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500 flex items-center gap-2">
                          <span>دسته: {d.item.category || 'عمومی'}</span>
                          {d.item.current_stock !== undefined && (
                            <span className="font-mono">موجودی: {formatPersianNumber(d.item.current_stock)} {d.item.unit}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="p-3">
                    <div className="flex items-center justify-center gap-2">
                      <DecimalInput aria-label={`مقدار ${d.item.name}`} 
                        min="0" 
                        step="any"
                        value={d.quantity} 
                        onValueChange={(v) => onUpdateItemQty(i, Number(v))} 
                        className="w-24 border border-slate-200 rounded-xl px-2.5 py-1 text-center font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" 
                        dir="ltr"
                      />
                      {onUpdateItemUnit && !priceLocked
                        ? <UnitChoice item={d.item} value={d.enteredUnit} onChange={unit => onUpdateItemUnit(i, unit)} label={`واحد مقدار ${d.item.name}`} />
                        : <span className="text-slate-500 font-bold">{d.enteredUnit ?? d.item.unit}</span>}
                    </div>
                    <MainQuantityNote item={d.item} quantity={d.quantity} enteredUnit={d.enteredUnit} held={resSummary.locationStock} way={actionType} className="text-center mt-1" />
                  </td>
                  {actionType === 'in' && (
                    <>
                      <td className="p-3">
                        <div className="flex items-center justify-center gap-1">
                          {priceLocked ? (
                            <span className="font-mono font-bold text-slate-900" title="قیمت خالص هر واحد در فاکتور مرجع">
                              {formatPersianPrice(d.unitPrice, currencyLabel, 4)}
                            </span>
                          ) : (
                            <DecimalInput aria-label={`قیمت واحد ${d.item.name}`} 
                              min="0" 
                              step="any"
                              value={d.unitPrice} 
                              onValueChange={(v) => onUpdateItemPrice(i, Number(v))} 
                              className="w-32 border border-slate-200 rounded-xl px-2.5 py-1 text-left font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white" 
                              dir="ltr"
                            />
                          )}
                        </div>
                        {!priceLocked && isRialCurrency(currencyLabel) && (
                          <RialEquivalent value={d.unitPrice} className="text-center" />
                        )}
                      </td>
                      <td className="p-3 text-center font-mono font-bold text-slate-900">
                        {formatPersianPrice(lineTotal, currencyLabel)}
                      </td>
                    </>
                  )}
                  {actionType === 'out' && (
                    <td className="p-3 text-center">
                      {resSummary.reservedForSelectedProject > 0 ? (
                        <span className="px-2.5 py-1 bg-purple-100 text-purple-950 rounded-lg border border-purple-300 font-bold inline-flex items-center gap-1">
                          <Lock size={12} />
                          <span>از سهم رزرو پروژه ({formatPersianNumber(resSummary.reservedForSelectedProject)} {d.item.unit})</span>
                        </span>
                      ) : resSummary.reservedForOtherProjects > 0 ? (
                        <span className="px-2.5 py-1 bg-amber-100 text-amber-950 rounded-lg border border-amber-300 font-bold inline-flex items-center gap-1">
                          <AlertTriangle size={12} />
                          <span>از موجودی آزاد (غیر رزروی)</span>
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 bg-slate-100 text-slate-800 rounded-lg border border-slate-200 font-bold">
                          {reservationsKnown ? 'موجودی عادی آزاد' : RESERVATIONS_NOT_READ}
                        </span>
                      )}
                    </td>
                  )}
                  <td className="p-3 text-center">
                    <button 
                      type="button" 
                      onClick={() => onRemove(d.item.id)} 
                      className="text-red-500 hover:text-red-700 bg-red-50 hover:bg-red-100 p-1.5 rounded-xl transition-colors cursor-pointer"
                      title="حذف این ردیف"
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Total Purchase Summary Card for Receipts */}
      {actionType === 'in' && (
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <ShoppingCart size={20} />
            </div>
            <div>
              <h4 className="font-bold text-emerald-950 text-sm">{labels.summaryTitle}</h4>
              <p className="text-xs text-emerald-700">
                {/* v9.0.346 (TD-803، یافته B08-34): صفحه رسید را نهایی ثبت می‌کند و موجودی در همان درخواست تغییر می‌کند */}
                {/* v10.0.242 (TD-1206): تأییدکننده با مجوز نام برده می‌شود، نه با نقش «حسابدار» */}
                موجودی با ثبت نهایی به‌روزرسانی می‌شود؛ {STOCK_VOUCHER_DRAFT_NOTE}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 self-end sm:self-auto bg-white px-4 py-2.5 rounded-xl border border-emerald-300 shadow-2xs">
            <div className="text-right">
              <span className="text-[11px] text-slate-500 block font-medium">{labels.totalLabel}</span>
              <strong className="text-base font-black text-emerald-900 font-mono">
                {formatPersianPrice(totalSum, currencyLabel)}
              </strong>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default DocItemsTable;
