import { useId } from 'react';
import { Plus, Package } from 'lucide-react';
import { Item } from '../../../types';
import { formatCurrencyLabel, formatPersianNumber, formatPersianPrice, codeInText } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import { SearchableSelect } from '../../SearchableSelect';
import type { StockDocumentForm } from '../../../hooks/documents/useStockDocumentForm';
import { PICK_LIST_URLS } from '../../../lib/permissions/pickLists';
import { reservedQuantityText } from '../../../lib/inventory/warehouseSellable';
import { RESERVATIONS_NOT_READ, UNKNOWN_NUMBER, type ReadState } from '../../../lib/readState';
import { stockInLabels } from '../../../lib/documents/stockInLabels';
import { DecimalInput, refuseInvalidDecimalInputs } from '../../common/DecimalInput';
import { UnitChoice } from '../../common/UnitChoice';
import { secondUnitOf } from '../../../lib/units/secondUnit';
import { RialEquivalent } from '../../common/RialEquivalent';
import { isRialCurrency } from '../../../lib/rialDisplay';

interface StockItemPickerProps {
  form: StockDocumentForm;
  /** the read of the reserved goods: until it is known, no limit of an exit is shown as if nothing were reserved */
  reservedRead: ReadState;
  onItemSelect: (val: string, rawItem?: Item) => void;
  onUnitSelect: (enteredUnit: string) => void;
  onAddItem: () => void;
  onCreateItem: () => void;
}

/**
 * TD-080 (بخش ۳): ردیف انتخاب کالا (جستجو، تعداد، فی خرید، افزودن) و نوار بررسی آنی موجودی/رزرو
 * کالای انتخاب‌شده — استخراج‌شده از DocumentsPage.
 */
export function StockItemPicker({ form, reservedRead, onItemSelect, onUnitSelect, onAddItem, onCreateItem }: StockItemPickerProps) {
  const fieldId = useId();
  const {
    actionType, docType, canCreateOrEditItem, getItemReservationSummary, currency, selectedItem,
    quantity, setQuantity, unitPrice, setUnitPrice, selectedItemObj, enteredUnit,
  } = form;
  // v10.1.6 (N-06): رسید تولید بی پروژه فقط محصول نهایی می‌گیرد و بهای واحدش بهای مواد به ریال است
  const production = docType === 'production_receipt';
  const twoUnits = secondUnitOf(selectedItemObj) !== null;
  const chosenUnit = twoUnits ? enteredUnit || selectedItemObj?.unit : '';

  return (
    <div className="border-t border-slate-200 pt-5 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-slate-800">
          <Package size={18} className="text-blue-600" />
          <h3 className="font-bold text-sm">
            {actionType === 'in' ? 'اقلام ورودی / خریداری‌شده' : 'اقلام و کالاهای حواله خروج'}
          </h3>
        </div>
        {actionType === 'out' && (
          <span className="text-xs text-amber-900 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200 font-bold">
            ⚠️ خروج کالا تنها از موجودی آزاد و غیررزروی امکان‌پذیر است
          </span>
        )}
      </div>

      <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
        <div data-decimal-scope="" className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className={`w-full ${twoUnits ? (actionType === 'in' ? 'md:col-span-4' : 'md:col-span-7') : (actionType === 'in' ? 'md:col-span-5' : 'md:col-span-8')}`}>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700">جست‌وجو و انتخاب کالا / ماده اولیه</label>
              {canCreateOrEditItem && (
                <button
                  type="button"
                  onClick={onCreateItem}
                  className="text-[11px] text-blue-600 hover:text-blue-800 font-bold flex items-center gap-1 hover:underline cursor-pointer"
                >
                  <Plus size={13} />
                  <span>تعریف کالا / افزودن تصویر کالا</span>
                </button>
              )}
            </div>
            <SearchableSelect ariaLabel="کالا"
              className="w-full shadow-2xs rounded-xl"
              fetchUrl={production ? `${PICK_LIST_URLS.items}?type=product` : PICK_LIST_URLS.items}
              mapResultToOption={(it: Item) => {
                const { totalReservedQty, reservedForOtherProjects, reservedElsewhere, reservedForSelectedProject, locationStock, maxAllowedForExit } = getItemReservationSummary(it);

                let label = `${codeInText(it.code)} - ${it.name} (موجودی فعلی: ${formatPersianNumber(it.current_stock)} ${it.unit})`;

                if (actionType === 'out') {
                  // v9.0.242 (TD-799): سقف خروج از موجودی انبار انتخاب‌شده هم کم است
                  if (locationStock !== Number(it.current_stock)) {
                    label += ` | 🏬 موجودی انبار مبدا: ${formatPersianNumber(locationStock)} ${it.unit}`;
                  }
                  if (!reservedRead.known) {
                    label += ` | ${RESERVATIONS_NOT_READ}`;
                  } else if (totalReservedQty > 0) {
                    if (reservedForOtherProjects > 0) {
                      label += ` | 🔒 رزرو سایر مصارف: ${reservedQuantityText(reservedForOtherProjects, reservedElsewhere)} ${it.unit}`;
                    }
                    if (reservedForSelectedProject > 0) {
                      label += ` | 🟢 سهم رزرو این پروژه: ${formatPersianNumber(reservedForSelectedProject)} ${it.unit}`;
                    }
                    label += ` | ▫️ سقف مجاز خروج: ${formatPersianNumber(maxAllowedForExit)} ${it.unit}`;
                  } else {
                    label += ` | ▫️ مجاز جهت خروج: ${formatPersianNumber(maxAllowedForExit)} ${it.unit}`;
                  }
                } else if (it.purchase_price) {
                  label += ` | فی خرید قبلی: ${formatPersianPrice(it.purchase_price, undefined, 4)} ${formatCurrencyLabel(currency)}`;
                }

                return {
                  value: it.id.toString(),
                  label,
                  disabled: actionType === 'out' && maxAllowedForExit <= 0
                };
              }}
              value={selectedItem}
              onChange={onItemSelect}
              placeholder="کد یا نام کالا را تایپ کنید..."
            />
          </div>

          <div className={twoUnits ? 'md:col-span-3' : 'md:col-span-2'}>
            <label htmlFor={`${fieldId}-quantity`} className="block text-xs font-bold mb-1.5 text-slate-700">تعداد / مقدار</label>
            <div className="flex items-start gap-1.5">
              <div className="flex-1 min-w-0">
                <DecimalInput id={`${fieldId}-quantity`} 
                  min="0" 
                  step="any" 
                  value={quantity} 
                  onValueChange={(v) => setQuantity(v ? Number(v) : '')} 
                  placeholder="۰"
                  className="w-full border border-slate-200 bg-white rounded-xl text-sm px-3 py-2 text-center font-mono font-bold focus:outline-none focus:ring-2 focus:ring-blue-500" 
                  dir="ltr" 
                />
              </div>
              {twoUnits && <UnitChoice item={selectedItemObj} value={enteredUnit} onChange={onUnitSelect} className="h-[38px] max-w-[50%]" />}
            </div>
          </div>

          {actionType === 'in' && (
            <div className="md:col-span-3">
              <label htmlFor={`${fieldId}-unit-price`} className="block text-xs font-bold mb-1.5 text-slate-700">
                {production ? `${stockInLabels(docType).unitPrice} (${formatCurrencyLabel('IRR')})` : `${chosenUnit ? `قیمت خرید هر ${chosenUnit}` : 'قیمت خرید واحد'} (فی - ${formatCurrencyLabel(currency)})`}
              </label>
              <DecimalInput id={`${fieldId}-unit-price`} 
                min="0" 
                step="any" 
                value={unitPrice} 
                onValueChange={(v) => setUnitPrice(v ? Number(v) : '')} 
                placeholder={production ? 'خالی: میانگین موزون بها' : 'مثال: ۱۰۰٬۰۰۰'}
                className="w-full border border-slate-200 bg-white rounded-xl text-sm px-3 py-2 text-left font-mono font-bold focus:outline-none focus:ring-2 focus:ring-blue-500" 
                dir="ltr" 
              />
              {(production || isRialCurrency(currency)) && <RialEquivalent value={unitPrice} />}
            </div>
          )}

          <div className={actionType === 'in' ? "md:col-span-2" : "md:col-span-2"}>
            <button 
              type="button" 
              onClick={(e) => { if (!refuseInvalidDecimalInputs(e.currentTarget)) onAddItem(); }} 
              className="w-full bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl flex items-center justify-center gap-1.5 text-xs sm:text-sm font-bold h-[38px] transition-all shadow-sm shrink-0 cursor-pointer"
            >
              <Plus size={18} /> افزودن به ردیف‌ها
            </button>
          </div>
        </div>

        {/* Instant Item Inspection Banner */}
        {selectedItemObj && actionType === 'out' && (
          <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-mono font-bold text-blue-900 bg-blue-50 px-2 py-0.5 rounded border border-blue-200"><CodeText value={selectedItemObj.code} /></span>
              <span className="font-bold text-slate-900">{selectedItemObj.name}</span>
            </div>
            {(() => {
              const { reservedForOtherProjects, reservedElsewhere, reservedForSelectedProject, locationStock, maxAllowedForExit } = getItemReservationSummary(selectedItemObj);
              return (
                <div className="flex flex-wrap items-center gap-2 font-mono">
                  <span className="px-2 py-0.5 bg-slate-100 rounded text-slate-700 border">موجودی کل: {formatPersianNumber(selectedItemObj.current_stock)} {selectedItemObj.unit}</span>
                  <span className="px-2 py-0.5 bg-slate-100 rounded text-slate-700 border">موجودی انبار مبدا: {formatPersianNumber(locationStock)} {selectedItemObj.unit}</span>
                  {reservedForOtherProjects > 0 && (
                    <span className="px-2 py-0.5 bg-purple-100 text-purple-950 rounded font-bold border border-purple-300">
                      🔒 رزرو سایر پروژه‌ها: {reservedQuantityText(reservedForOtherProjects, reservedElsewhere)} {selectedItemObj.unit}
                    </span>
                  )}
                  {reservedForSelectedProject > 0 && (
                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-950 rounded font-bold border border-emerald-300">
                      🟢 رزرو پروژه انتخاب‌شده: {formatPersianNumber(reservedForSelectedProject)} {selectedItemObj.unit}
                    </span>
                  )}
                  <span className="px-2.5 py-0.5 bg-amber-100 text-amber-950 rounded font-bold border border-amber-300">
                    حداکثر مجاز خروج: {reservedRead.known ? `${formatPersianNumber(maxAllowedForExit)} ${selectedItemObj.unit}` : `${UNKNOWN_NUMBER} (${RESERVATIONS_NOT_READ})`}
                  </span>
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
