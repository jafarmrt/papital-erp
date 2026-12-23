import { Item } from '../../types';
import { ChevronRight, ChevronLeft, Cloud, Edit2, Archive, Lock, CheckCircle2, Hash } from 'lucide-react';
import { cn, formatPersianNumber, formatPersianPrice, parseMultiValue, formatMultiValue, codeInText } from '../../utils';
import { CodeText } from '../common/CodeText';
import { SafeImage } from '../SafeImage';
import { ActionMenu } from '../ActionMenu';
import { ListStateRow } from '../common/ListState';
import { knownCount, type ReadState } from '../../lib/readState';

export { parseMultiValue, formatMultiValue };

interface ItemsTableProps {
  sortedItems: Item[];
  warehouses: any[];
  sortConfig: { key: string; direction: 'asc' | 'desc' } | null;
  requestSort: (key: string) => void;
  loading: boolean;
  read: ReadState;
  onViewImage: (url: string) => void;
  /** v9.0.209 (O14): هر کار فقط وقتی داده می‌شود که کاربر مجوز همان مسیر سرور را دارد (ویرایش، حذف، همگام‌سازی) */
  onEditItem?: (item: Item) => void;
  onArchiveItem?: (itemId: number) => void;
  onSyncItem?: (itemId: number) => void;
  /** v10.1.9 (D-15): «تغییر کد», only with `products.change_code` */
  onChangeCode?: (item: Item) => void;
  syncingItemId?: number | null;
  page: number;
  totalPages: number;
  totalItems: number;
  onPageChange: (newPage: number) => void;
}

export function ItemsTable({
  sortedItems,
  warehouses,
  sortConfig,
  requestSort,
  loading,
  read,
  onViewImage,
  onEditItem,
  onArchiveItem,
  onSyncItem,
  onChangeCode,
  syncingItemId,
  page,
  totalPages,
  totalItems,
  onPageChange
}: ItemsTableProps) {
  const hasActions = Boolean(onEditItem || onArchiveItem || onSyncItem || onChangeCode);
  return (
    <div className="flex-1 flex flex-col min-h-[300px] justify-between">
      <div className="overflow-auto relative flex-1">
        {loading && (
          <div className="absolute inset-0 bg-white/60 backdrop-blur-xs z-10 flex items-center justify-center">
            <div className="animate-spin rounded-full h-9 w-9 border-3 border-blue-600 border-t-transparent shadow-md"></div>
          </div>
        )}
        <table className="phone-cards w-full text-xs text-right border-collapse">
          <thead className="bg-slate-100/80 text-slate-700 border-b border-slate-200 sticky top-0 text-xs font-bold z-0 backdrop-blur-xs">
            <tr>
              <th className="p-3 w-16 text-center">تصویر</th>
              <th className="p-3 cursor-pointer hover:bg-slate-200/80 transition-colors" onClick={() => requestSort('category')}>
                دسته‌بندی {sortConfig?.key === 'category' ? (sortConfig.direction === 'asc' ? '▲' : '▼') : ''}
              </th>
              <th className="p-3 cursor-pointer hover:bg-slate-200/80 transition-colors" onClick={() => requestSort('code')}>
                کد شناسایی {sortConfig?.key === 'code' ? (sortConfig.direction === 'asc' ? '▲' : '▼') : ''}
              </th>
              <th className="p-3 cursor-pointer hover:bg-slate-200/80 transition-colors" onClick={() => requestSort('name')}>
                نام قلم کالا {sortConfig?.key === 'name' ? (sortConfig.direction === 'asc' ? '▲' : '▼') : ''}
              </th>
              <th className="p-3">مشخصات فنی</th>
              <th className="p-3 text-center">توزیع فیزیکی انبارها</th>
              <th className="p-3 text-center cursor-pointer hover:bg-slate-200/80 transition-colors" onClick={() => requestSort('reorder_point')}>
                نقطه سفارش {sortConfig?.key === 'reorder_point' ? (sortConfig.direction === 'asc' ? '▲' : '▼') : ''}
              </th>
              <th className="p-3 text-center cursor-pointer hover:bg-slate-200/80 transition-colors" onClick={() => requestSort('weighted_average_cost')}>
                میانگین موزون بها {sortConfig?.key === 'weighted_average_cost' ? (sortConfig.direction === 'asc' ? '▲' : '▼') : ''}
              </th>
              <th className="p-3 text-center cursor-pointer hover:bg-slate-200/80 transition-colors" onClick={() => requestSort('current_stock')}>
                وضعیت موجودی {sortConfig?.key === 'current_stock' ? (sortConfig.direction === 'asc' ? '▲' : '▼') : ''}
              </th>
              <th className="p-3">واحد</th>
              {hasActions && <th className="p-3 text-center">عملیات</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {sortedItems.map((item, idx) => {
              const rPoint = (item as any).reorder_point || 0;
              const avgCost = (item as any).weighted_average_cost || 0;
              const isUnderReorder = item.current_stock <= rPoint && rPoint > 0;

              return (
                <tr key={`item-row-${item.id || idx}-${idx}`} className="hover:bg-blue-50/30 transition-colors group">
                  <td className="p-3 text-center" data-phone="hide">
                    {item.thumbnail ? (
                      <SafeImage
                        src={item.thumbnail}
                        alt={item.name}
                        onClick={() => onViewImage((item.image || item.thumbnail)!)}
                        className="w-9 h-9 object-cover rounded-lg shadow-sm border border-slate-200 m-auto cursor-pointer group-hover:scale-105 transition-all"
                      />
                    ) : (
                      <span className="text-[11px] text-slate-500 font-mono">#{formatPersianNumber(idx + 1)}</span>
                    )}
                  </td>
                  <td className="p-3 text-slate-600 font-medium" data-label="دسته‌بندی">
                    {item.category ? (
                       <span className="bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-slate-200">{item.category}</span>
                    ) : <span className="text-slate-300">-</span>}
                  </td>
                  <td className="p-3 font-mono font-bold text-slate-700 dir-ltr text-right" data-label="کد"><CodeText value={item.code} /></td>
                  <td className="p-3 font-bold text-slate-900" data-phone="title">{item.name}</td>
                  
                  <td className="p-3 text-slate-600 text-xs text-right" data-phone="hide">
                    <div className="flex flex-col gap-1">
                      {item.color && (
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="text-slate-500 text-[11px]">🎨 رنگ:</span>
                          {parseMultiValue(item.color).map((c: string, cIdx: number) => (
                            <span key={cIdx} className="bg-blue-50 text-blue-700 border border-blue-200 px-1.5 py-0.5 rounded-md text-[11px] font-bold">
                              {c}
                            </span>
                          ))}
                        </div>
                      )}
                      {item.material && (
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="text-slate-500 text-[11px]">💠 جنس:</span>
                          {parseMultiValue(item.material).map((m: string, mIdx: number) => (
                            <span key={mIdx} className="bg-amber-50 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded-md text-[11px] font-bold">
                              {m}
                            </span>
                          ))}
                        </div>
                      )}
                      {item.weight && <span className="text-slate-500 text-[11px]">⚖️ وزن: {formatPersianNumber(item.weight)} گرم</span>}
                      {item.size && <span className="text-slate-500 text-[11px]">📏 اندازه: {formatPersianNumber(item.size)} میلی‌متر</span>}
                      {!item.color && !item.weight && !item.material && !item.size && <span className="text-slate-300">-</span>}
                    </div>
                  </td>

                  {/* Multi-Location inventory break-up */}
                  <td className="p-3 text-center" data-phone="hide">
                    <div className="flex flex-wrap justify-center items-center gap-1.5">
                      {warehouses.map(w => {
                        const val = (item as any)[`stock_${w.code}`] || 0;
                        let badgeColor = "bg-slate-50 text-slate-700 border-slate-200";
                        if (w.code === 'main') badgeColor = "bg-indigo-50 text-indigo-700 border-indigo-200";
                        else if (w.code === 'workshop') badgeColor = "bg-orange-50 text-orange-700 border-orange-200";
                        else if (w.code === 'showroom') badgeColor = "bg-emerald-50 text-emerald-700 border-emerald-200";
                        return (
                          <span key={w.code} className={`px-2 py-0.5 rounded-md font-mono text-[11px] font-bold border ${badgeColor}`} title={w.name}>
                            {w.name}: {formatPersianNumber(val)}
                          </span>
                        );
                      })}
                    </div>
                  </td>

                  {/* Reorder Point limit */}
                  <td className="p-3 text-center font-mono font-medium text-slate-600" data-phone="hide">
                    {rPoint > 0 ? (
                      <span className={cn(
                        "px-2.5 py-0.5 rounded-full font-bold text-[11px]",
                        isUnderReorder ? "bg-red-100 text-red-700 border border-red-200" : "bg-slate-100 text-slate-700 border border-slate-200"
                      )}>
                        {formatPersianNumber(rPoint)}
                      </span>
                    ) : <span className="text-slate-300">-</span>}
                  </td>

                  {/* Weighted average cost, always in IRR (O11) */}
                  <td className="p-3 text-center font-mono font-bold text-slate-800" data-label="میانگین موزون بها">
                    {avgCost > 0 ? (
                      <span className="bg-slate-50 border border-slate-200 px-2 py-1 rounded-lg text-[11px]" title="میانگین موزون بهای هر واحد، به ریال">
                        {formatPersianPrice(avgCost, 'IRR')}
                      </span>
                    ) : <span className="text-slate-300">-</span>}
                  </td>

                  {/* Final Totals */}
                  <td className="p-3 text-center font-bold" data-label="موجودی">
                    <div className="flex flex-col items-center gap-1">
                      <span className={cn(
                        "text-xs px-2.5 py-0.5 rounded-lg border font-mono font-bold",
                        isUnderReorder ? "bg-red-50 text-red-700 border-red-200" : "text-blue-700 bg-blue-50 border-blue-200"
                      )} title="موجودی کل انبار">
                        کل: {formatPersianNumber(item.current_stock)}
                      </span>

                      {((item as any).reserved_stock || 0) > 0 && (
                        <span 
                          className="text-[11px] bg-amber-100 text-amber-900 px-2 py-0.5 rounded-md border border-amber-300 font-bold flex items-center gap-1"
                          title={`رزرو شده در پروژه‌ها: ${((item as any).reservations || []).map((r: any) => `${codeInText(r.projectCode)} (${formatPersianNumber(r.reservedQty)} ${r.unit})`).join('، ')}`}
                        >
                          <Lock size={10} className="text-amber-700" />
                          رزرو: {formatPersianNumber((item as any).reserved_stock)}
                        </span>
                      )}

                      {((item as any).reserved_stock || 0) > 0 && (
                        <span 
                          className="text-[11px] bg-emerald-100 text-emerald-900 px-2 py-0.5 rounded-md border border-emerald-300 font-bold flex items-center gap-1"
                          title="موجودی آزاد و قابل تخصیص"
                        >
                          <CheckCircle2 size={10} className="text-emerald-700" />
                          آزاد: {formatPersianNumber((item as any).available_stock ?? item.current_stock)}
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="p-3 text-slate-600 font-medium" data-label="واحد">{item.unit}</td>
                  
                  {/* Soft Delete & Operations Control */}
                  {hasActions && (
                    <td className="p-3 text-center" data-phone="actions">
                      <div className="flex justify-center items-center gap-1.5">
                        {onEditItem && <button
                          onClick={() => onEditItem(item)}
                          className="bg-blue-50 text-blue-600 hover:bg-blue-100 font-bold px-2.5 py-1 rounded-lg text-[11px] transition-colors cursor-pointer flex items-center gap-1 shadow-2xs"
                          title="ویرایش قلم کالا"
                        >
                          <Edit2 size={12} />
                          ویرایش
                        </button>}
                        {(onSyncItem || onArchiveItem || onChangeCode) && <ActionMenu
                          align="left"
                          title="عملیات کالا"
                          items={[
                            ...(onChangeCode ? [{
                              label: 'تغییر کد',
                              icon: Hash,
                              onClick: () => onChangeCode(item),
                            }] : []),
                            ...(onSyncItem ? [{
                              label: syncingItemId === item.id ? 'در حال همگام‌سازی...' : 'همگام‌سازی ووکامرس',
                              icon: Cloud,
                              onClick: () => onSyncItem(item.id),
                              disabled: syncingItemId === item.id || !item.code,
                            }] : []),
                            ...(onArchiveItem ? [{
                              label: 'بایگانی کالا',
                              icon: Archive,
                              onClick: () => onArchiveItem(item.id),
                              variant: 'danger' as const,
                            }] : []),
                          ]}
                        />}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
            {!loading && sortedItems.length === 0 && (
              <ListStateRow colSpan={hasActions ? 11 : 10} read={read} failedTitle="فهرست کالاها از سرور خوانده نشد" empty="هیچ کالایی برای نمایش یافت نشد." />
            )}
          </tbody>
        </table>
      </div>
      
      <div className="p-3.5 bg-slate-50/80 border-t border-slate-200 flex items-center justify-between mt-auto">
        <span className="text-xs text-slate-500 font-medium">
          نمایش {knownCount(read, sortedItems.length)} مورد {totalItems > 0 ? `از کل ${formatPersianNumber(totalItems)} مورد` : ''}
        </span>
        {totalPages > 1 && (
          <div className="flex items-center gap-1.5">
            <button aria-label="صفحه قبل" 
              disabled={page === 1}
              onClick={() => onPageChange(page - 1)}
              className="p-1.5 border border-slate-300/80 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-600 cursor-pointer transition-all shadow-2xs"
            >
              <ChevronRight size={16} />
            </button>
            <span className="text-xs font-bold px-2 text-slate-700">
              صفحه {formatPersianNumber(page)} از {formatPersianNumber(totalPages)}
            </span>
            <button aria-label="صفحه بعد" 
              disabled={page === totalPages}
              onClick={() => onPageChange(page + 1)}
              className="p-1.5 border border-slate-300/80 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-600 cursor-pointer transition-all shadow-2xs"
            >
              <ChevronLeft size={16} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default ItemsTable;

