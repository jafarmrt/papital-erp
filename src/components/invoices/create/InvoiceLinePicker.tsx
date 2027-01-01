import { useEffect, useEffectEvent, useId, useRef } from 'react';
import { ADD_ROW_SHORTCUT_TITLE, isAddRowShortcut, windowOpenOverPage } from '../../../lib/addRowShortcut';
import { Plus } from 'lucide-react';
import type { Item, ItemPrice } from '../../../types';
import { formatCurrencyLabel, codeInText, formatPersianDate, formatPersianNumber, formatPersianPrice } from '../../../utils';
import { SearchableSelect } from '../../SearchableSelect';
import { DecimalInput, refuseInvalidDecimalInputs } from '../../common/DecimalInput';
import { reservedQuantityText } from '../../../lib/inventory/warehouseSellable';
import { getSellableStock } from '../../../lib/stockAvailability';
import { itemPickWithReservedUrl } from '../../../lib/permissions/pickLists';
import type { WarehouseItem } from '../../../hooks/queries/useSettingsQueries';
import { INVOICE_FIELD, INVOICE_LABEL, INVOICE_NUMBER_FIELD } from './invoiceFormStyles';
import { RialEquivalent } from '../../common/RialEquivalent';
import { isRialCurrency } from '../../../lib/rialDisplay';
import { amountDecimalsOf } from '../../../lib/currencyScale';
import type { LineDiscountKind } from '../../../lib/invoices/invoiceDiscount';
import { LineDiscountField } from './LineDiscountField';

/** متن‌هایی که آزمون‌ها می‌خوانند */
export const INVOICE_LINE_TEXT = {
  itemPlaceholder: 'کد یا نام کالا را بنویسید',
  add: 'افزودن به فهرست',
  shortcut: ADD_ROW_SHORTCUT_TITLE,
  manualPrice: 'ورود دستی قیمت',
} as const;

type Amount = number | '';

interface InvoiceLinePickerProps {
  location: string;
  status: string;
  editingDocId: number | null;
  warehouses: WarehouseItem[];
  currency: string;
  selectedItem: string;
  onItemSelect: (value: string, raw?: Item) => void;
  /** قیمت‌های فهرست قیمت کالای برگزیده به ارز سند (`pricesForCurrency`) */
  prices: ItemPrice[];
  /** the day of the document (ISO), whose prices these are */
  date?: string;
  quantity: Amount;
  onQuantityChange: (value: Amount) => void;
  unitPrice: Amount;
  onUnitPriceChange: (value: Amount) => void;
  discount: Amount;
  onDiscountChange: (value: Amount) => void;
  discountKind: LineDiscountKind;
  onDiscountKindChange: (kind: LineDiscountKind) => void;
  /** v12: the percent of the whole invoice, which a line without a discount of its own takes */
  invoicePercent: number | null;
  onAdd: () => void;
}

/** برچسب کالا در فهرست انتخاب: کد، نام و موجودی قابل فروش انبار خروج */
export function invoiceItemOptionLabel(it: Item, location: string, warehouses: WarehouseItem[]): string {
  const { loc, total, reserved, reservedElsewhere, sellable } = getSellableStock(it, location);
  const whName = warehouses.find(w => w.code === location)?.name || location || 'انبار انتخابی';
  const stock = location
    ? `${whName}: ${formatPersianNumber(loc)} | رزرو: ${reservedQuantityText(reserved, reservedElsewhere)} | قابل فروش: ${formatPersianNumber(sellable)} ${it.unit}`
    : `کل: ${formatPersianNumber(total)} | رزرو: ${formatPersianNumber(reserved)} | قابل فروش: ${formatPersianNumber(sellable)} ${it.unit}`;
  return `${codeInText(it.code)} - ${it.name} (${stock})`;
}

const amountOf = (text: string): Amount => (text ? Number(text) : '');

/**
 * v10.2.4 (گزینه «ج»): ردیف افزودن کالای فاکتور. انتخابگر کالا یک ردیف کامل می‌گیرد و فهرست قیمت، تعداد، مبلغ واحد،
 * تخفیف و دکمه افزودن در ردیف دوم‌اند؛ روی گوشی همه زیر هم.
 */
export function InvoiceLinePicker(props: InvoiceLinePickerProps) {
  const id = useId();
  const { location, status, editingDocId, warehouses, currency, selectedItem, onItemSelect, prices, date,
    quantity, onQuantityChange, unitPrice, onUnitPriceChange, discount, onDiscountChange, discountKind, onDiscountKindChange, invoicePercent, onAdd } = props;
  // v12 (request 25): lists with no price on the day of the document are offered at today's price, and the form says so
  const missingDay = selectedItem ? prices.filter(p => p.forDay === false) : [];
  const currencyLabel = formatCurrencyLabel(currency);
  // v11 phase 6.3 (U3): a rial price is typed in rial; its toman equivalent sits beside the label (the row aligns at the bottom)
  const isRial = isRialCurrency(currency);
  // v12 (start plan V12_WORKLOG_IMPORT_START_PLAN.md part B): Alt+N or Insert adds the line as the button does, as in the voucher
  // form, and puts the focus back on the item picker for the next line; not while a window is open over the page
  const scopeRef = useRef<HTMLDivElement>(null);
  const onShortcutKey = useEffectEvent((e: KeyboardEvent) => {
    if (!isAddRowShortcut(e) || windowOpenOverPage()) return;
    e.preventDefault();
    if (refuseInvalidDecimalInputs(scopeRef.current)) return;
    onAdd();
    document.getElementById(`${id}-item`)?.focus();
  });
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => onShortcutKey(e);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  return (
    <div ref={scopeRef} data-decimal-scope="" className="grid grid-cols-2 sm:grid-cols-6 lg:grid-cols-12 gap-3 items-end bg-slate-50 p-3 sm:p-4 rounded-xl border border-slate-200">
      <div className="col-span-2 sm:col-span-6 lg:col-span-12">
        <label htmlFor={`${id}-item`} className={INVOICE_LABEL}>کالا</label>
        <SearchableSelect
          id={`${id}-item`}
          key={`item-select-${location}-${status}-${editingDocId ?? 'new'}`}
          className="w-full"
          fetchUrl={itemPickWithReservedUrl(editingDocId)}
          mapResultToOption={(it: Item) => ({
            value: it.id.toString(),
            label: invoiceItemOptionLabel(it, location, warehouses),
            disabled: status === 'final' && getSellableStock(it, location).sellable <= 0,
          })}
          value={selectedItem}
          onChange={onItemSelect}
          placeholder={INVOICE_LINE_TEXT.itemPlaceholder}
        />
      </div>
      <div className="col-span-2 sm:col-span-6 lg:col-span-3">
        <label htmlFor={`${id}-price-list`} className={INVOICE_LABEL}>فهرست قیمت</label>
        <select id={`${id}-price-list`} className={INVOICE_FIELD} defaultValue=""
          onChange={e => e.target.value && onUnitPriceChange(Number(e.target.value))}
          disabled={!selectedItem || prices.length === 0}>
          <option value="">{INVOICE_LINE_TEXT.manualPrice}</option>
          {prices.map((p, i) => (
            <option key={`price-opt-${p.id || i}-${i}`} value={p.price}>{p.title} - {formatPersianPrice(p.price, undefined, amountDecimalsOf(p.currency))} {formatCurrencyLabel(p.currency)}{p.forDay === false ? ` (قیمت جاری، از ${formatPersianDate(p.effectiveFrom)})` : ''}</option>
          ))}
        </select>
      </div>
      <div className="col-span-1 sm:col-span-2 lg:col-span-2">
        <label htmlFor="invoice-line-quantity" className={INVOICE_LABEL}>تعداد</label>
        <DecimalInput id="invoice-line-quantity" min="0" step="any" value={quantity} onValueChange={v => onQuantityChange(amountOf(v))} className={INVOICE_NUMBER_FIELD} />
      </div>
      <div className="col-span-1 sm:col-span-2 lg:col-span-2">
        <div className="flex flex-wrap items-baseline">
          <label htmlFor="invoice-line-unit-price" className={INVOICE_LABEL}>مبلغ واحد ({currencyLabel})</label>
          {isRial && <RialEquivalent inline id="invoice-line-unit-price-equivalent" value={unitPrice} />}
        </div>
        <DecimalInput id="invoice-line-unit-price" aria-describedby={isRial ? 'invoice-line-unit-price-equivalent' : undefined} min="0" value={unitPrice} onValueChange={v => onUnitPriceChange(amountOf(v))} className={INVOICE_NUMBER_FIELD} />
      </div>
      <div className="col-span-1 sm:col-span-2 lg:col-span-3">
        <LineDiscountField kind={discountKind} onKindChange={onDiscountKindChange} value={discount} onChange={onDiscountChange}
          quantity={quantity} unitPrice={unitPrice} currency={currency} invoicePercent={invoicePercent} />
      </div>
      <div className="col-span-1 sm:col-span-6 lg:col-span-2">
        <button type="button" title={INVOICE_LINE_TEXT.shortcut} onClick={(e) => { if (!refuseInvalidDecimalInputs(e.currentTarget)) onAdd(); }}
          className="w-full min-h-[44px] bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded-xl flex items-center justify-center gap-1.5 text-sm font-bold transition-colors shadow-sm">
          <Plus size={16} aria-hidden="true" /> {INVOICE_LINE_TEXT.add}
        </button>
      </div>
      {missingDay.length > 0 && (
        <p role="status" className="col-span-full text-xs text-amber-800">
          برای {formatPersianDate(date)} در {missingDay.map(p => `«${p.title}»`).join('، ')} قیمتی ثبت نشده است؛ قیمت جاری پیشنهاد می‌شود.
        </p>
      )}
    </div>
  );
}
