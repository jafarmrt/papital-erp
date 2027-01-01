import { useEffect, useEffectEvent, useId, useState } from 'react';
import { FileText, Search, X } from 'lucide-react';
import { toast } from 'react-hot-toast';
import type { Item } from '../../types';
import { formatPersianNumber } from '../../utils';
import { useCrmStockItemsQuery, useCrmStockSearchQuery, CRM_STOCK_SEARCH_ROWS } from '../../hooks/queries/useCrmQueries';
import { useItemSalePricesQuery } from '../../hooks/queries/useStockWindowQueries';
import { useWarehousesQuery, type WarehouseItem } from '../../hooks/queries/useSettingsQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';
import { withPickRows } from '../../hooks/queries/usePickListRows';
import { useDebounce } from '../../hooks/useDebounce';
import { useHasAnyPermission } from '../../contexts/AuthContext';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { READ_PERMISSIONS } from '../../lib/recordReadPermissions';
import { isCutPickList } from '../../lib/permissions/pickListCap';
import { leadCurrency } from '../../lib/crm/leadCurrencyTotals';
import type { LeadPick } from '../../lib/crm/leadPicks';
import { pricesForCurrency } from '../../lib/invoices/invoiceLine';
import { priceInList } from '../../lib/items/pricingPage';
import type { ReadState } from '../../lib/readState';
import { normalizeSearchText } from '../../lib/search/searchText';
import { ListState } from '../common/ListState';
import { LeadStockRow, type StockRowPrice } from './LeadStockRow';

const NO_ITEMS: Item[] = [];
const NO_WAREHOUSES: WarehouseItem[] = [];
const KINDS: ReadonlyArray<{ type: Item['type']; label: string }> = [{ type: 'product', label: 'محصول‌ها' }, { type: 'raw_material', label: 'مواد اولیه' }];

interface LeadStockTabProps {
  /** of the sales file: its proforma is in this currency */
  currency: string | null | undefined;
  picks: readonly LeadPick[];
  /** only for a file that may still take a proforma */
  onPick?: (pick: LeadPick) => void;
  onIssue?: () => void;
}

/**
 * The stock tab of a sales file. v12 evaluation: the products come first, with their sale price, and a good picked here goes
 * to the proforma of the file. Before, it listed every item by code, raw materials among them, without a price.
 *
 * 10.3 (ARCH review finding 3, part 12): the items and warehouses come through the shared cache, read again each time the
 * tab opens (it is mounted only while open), and a stock change refreshes it.
 */
export function LeadStockTab({ currency, picks, onPick, onIssue }: LeadStockTabProps) {
  const fieldId = useId();
  const rial = useRialDisplay();
  const mayPrice = useHasAnyPermission(READ_PERMISSIONS.itemSalePrices);
  const [type, setType] = useState<Item['type']>('product');
  const [searchTerm, setSearchTerm] = useState('');
  const [pickedList, setPickedList] = useState<string | null>(null);

  const itemsQuery = useCrmStockItemsQuery(type, true);
  const warehousesQuery = useWarehousesQuery({ enabled: true, readOnEveryOpening: true });
  const itemsRead = useOpeningRead(itemsQuery, true);
  const warehousesRead = useOpeningRead(warehousesQuery, true);
  const items = itemsRead.data ?? NO_ITEMS;
  const warehouses = warehousesRead.data ?? NO_WAREHOUSES;
  // v11 phase 6.1ch (C13): a list cut at the cap also lists the server's matches for the search
  const search = useDebounce(searchTerm.trim(), 300);
  const serverSearch = useCrmStockSearchQuery(type, search, isCutPickList(items));
  const failedAt = Math.max(itemsRead.failedAt, warehousesRead.failedAt);
  const loading = (itemsRead.data === undefined || warehousesRead.data === undefined) && failedAt === 0;
  // one message when both reads fail, each at its own moment (review N1)
  const sayFailed = useEffectEvent(() => { toast.error('خطا در دریافت اطلاعات موجودی انبارها', { id: 'crm-stock-failed' }); });
  useEffect(() => {
    if (failedAt) sayFailed();
  }, [failedAt]);

  // review of #406 (U21): a code typed in Persian digits is found too
  const term = normalizeSearchText(searchTerm);
  const matches = items.filter(item => !term || [item.code, item.name, item.category].some(text => text && normalizeSearchText(text).includes(term)));
  const serverMatches = search !== '' && search === searchTerm.trim() ? serverSearch.data ?? NO_ITEMS : NO_ITEMS;
  const shown = withPickRows(matches, serverMatches).slice(0, CRM_STOCK_SEARCH_ROWS);

  const read: ReadState = {
    loading: loading || serverSearch.isFetching,
    error: itemsRead.error ?? warehousesRead.error ?? serverSearch.error,
    known: itemsRead.data !== undefined && warehousesRead.data !== undefined,
    retry: () => Promise.all([itemsQuery, warehousesQuery, serverSearch].filter(query => query.isError).map(query => query.refetch())),
  };

  const pricesRead = useItemSalePricesQuery(shown.map(item => Number(item.id)), mayPrice && !loading);
  const lists = pricesRead.data?.strategies ?? [];
  const list = pickedList !== null && lists.includes(pickedList) ? pickedList : lists[0] ?? '';
  const priceOf = (item: Item): StockRowPrice => {
    if (!mayPrice) return { state: 'hidden' };
    if (!pricesRead.data) return { state: pricesRead.isError ? 'failed' : 'reading' };
    const price = priceInList(pricesRead.data.prices, Number(item.id), list);
    const [usable] = pricesForCurrency(price ? [price] : [], leadCurrency(currency));
    return usable ? { state: 'known', price: Number(usable.price), currency: leadCurrency(usable.currency) } : { state: 'none' };
  };

  return (
    <div className="flex-1 space-y-3">
      {onPick && picks.length > 0 && (
        <section aria-label="کالاهای انتخاب‌شده برای پیش‌فاکتور" className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 space-y-2">
          <ul className="space-y-1">
            {picks.map(p => (
              <li key={p.itemId} className="flex items-center justify-between gap-2 text-xs text-slate-800">
                <span className="min-w-0">
                  <span className="font-bold">{p.name}</span> · {formatPersianNumber(p.quantity)} {p.unit} · {p.price === null ? 'بی قیمت' : rial.money(p.price, p.currency)}
                </span>
                <button type="button" onClick={() => onPick({ ...p, quantity: 0 })} aria-label={`برداشتن ${p.name}`} className="p-1.5 rounded-md text-rose-600 hover:bg-rose-100 cursor-pointer"><X size={13} /></button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={onIssue} className="min-h-[36px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer">
            <FileText size={13} aria-hidden="true" /> صدور پیش‌فاکتور با این {formatPersianNumber(picks.length)} کالا
          </button>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="نوع کالا" className="flex rounded-xl border border-slate-200 overflow-hidden">
          {KINDS.map(kind => (
            <button key={kind.type} type="button" aria-pressed={type === kind.type} onClick={() => setType(kind.type)}
              className={`min-h-[36px] px-3 text-xs font-bold cursor-pointer ${type === kind.type ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
              {kind.label}
            </button>
          ))}
        </div>
        {lists.length > 1 && (
          <label htmlFor={`${fieldId}-list`} className="flex items-center gap-1.5 text-[11px] text-slate-600">
            فهرست قیمت
            <select id={`${fieldId}-list`} value={list} onChange={e => setPickedList(e.target.value)} className="min-h-[36px] px-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-blue-500 cursor-pointer">
              {lists.map(title => <option key={title} value={title}>{title}</option>)}
            </select>
          </label>
        )}
      </div>

      <div className="relative">
        <Search className="absolute right-3 top-2.5 text-slate-400" size={16} />
        <input
          type="text"
          placeholder="جست‌وجو کالا با کد، نام یا دسته‌بندی..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full pr-9 pl-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-blue-500 focus:bg-white transition-all"
        />
      </div>

      {loading || shown.length === 0 ? (
        <ListState
          read={read}
          failedTitle="موجودی انبارها از سرور خوانده نشد"
          loading={<div role="status" className="p-8 text-center text-slate-500 text-xs">در حال دریافت موجودی انبارها...</div>}
          empty="هیچ کالایی یافت نشد."
        />
      ) : (
        <ul className="space-y-2">
          {shown.map(item => (
            <LeadStockRow key={item.id} item={item} warehouses={warehouses} price={priceOf(item)} picked={picks.find(p => p.itemId === Number(item.id))} onPick={onPick} />
          ))}
        </ul>
      )}
    </div>
  );
}
