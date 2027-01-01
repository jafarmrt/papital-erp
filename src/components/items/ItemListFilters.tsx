import { ITEM_STOCK_FILTER_LABELS, ITEM_STOCK_FILTERS, parseItemStockFilter, type ItemListFilter } from '../../lib/items/itemListSort';

interface ItemListFiltersProps {
  value: ItemListFilter;
  onChange: (next: ItemListFilter) => void;
  categories: Array<{ name: string }>;
}

const SELECT_CLASS = 'w-full sm:w-44 min-h-11 sm:min-h-0 px-3 py-2 rounded-xl border border-slate-300/80 text-base sm:text-xs font-bold text-slate-700 bg-white shadow-2xs outline-none focus:ring-2 focus:ring-blue-500';

/** v12: the category and the stock filter beside the search of the item list; the server applies both */
export function ItemListFilters({ value, onChange, categories }: ItemListFiltersProps) {
  return (
    <>
      <select aria-label="دسته‌بندی کالا" value={value.category} onChange={e => onChange({ ...value, category: e.target.value })} className={SELECT_CLASS}>
        <option value="">همه دسته‌بندی‌ها</option>
        {categories.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
      </select>
      <select aria-label="وضعیت موجودی" value={value.stock ?? ''} onChange={e => onChange({ ...value, stock: parseItemStockFilter(e.target.value) })} className={SELECT_CLASS}>
        <option value="">همه موجودی‌ها</option>
        {ITEM_STOCK_FILTERS.map(f => <option key={f} value={f}>{ITEM_STOCK_FILTER_LABELS[f]}</option>)}
      </select>
    </>
  );
}
