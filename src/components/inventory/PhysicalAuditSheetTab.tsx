import { useEffect, useId, useRef } from 'react';
import { Search } from 'lucide-react';
import { formatPersianNumber } from '../../utils';
import { CodeText } from '../common/CodeText';
import toast from 'react-hot-toast';
import type { WarehouseItem } from '../../hooks/queries/useSettingsQueries';
import { useOnlineStatus } from '../../lib/pwa/useOnlineStatus';
import { usePhoneWidth } from '../../lib/pwa/usePhoneWidth';
import { auditCountError } from '../../lib/inventoryAudit/auditSheet';
import { AuditCountInput, AuditFinishButton, AuditMovedNote, AuditSheetCardList, AuditSubmitButton, AuditVariance, type AuditCardItem } from './AuditSheetCards';
import { ListPager } from '../common/ListPager';
import { ListStateRow } from '../common/ListState';
import type { ReadState } from '../../lib/readState';

interface PhysicalAuditSheetTabProps {
  /** کد انبار شمارش (TD-480) */
  selectedLocation: string;
  /** the read behind the list */
  read: ReadState;
  /** نام انبار شمارش */
  locationLabel: string;
  warehouses: WarehouseItem[];
  warehousesFailed: boolean;
  onRequestLocationChange: (code: string) => void;
  nextRef: string;
  notes: string;
  setNotes: (val: string) => void;
  searchQuery: string;
  setSearchQuery: (val: string) => void;
  categoryFilter: string;
  setCategoryFilter: (val: string) => void;
  categories: string[];
  filteredItems: AuditCardItem[];
  auditedItemsMap: Record<number, AuditCardItem>;
  submitting: boolean;
  errorMsg: string | null;
  successMsg: string | null;
  handlePhysicalChange: (itemId: number, value: string) => void;
  handleCountUnitChange: (itemId: number, enteredUnit: string) => void;
  /** v12: the count is over; the book stock and the differences are on the screen */
  reviewing: boolean;
  /** the book stock of the counted items is being read for the review */
  finishing: boolean;
  /** item id → the book stock its count was typed beside, when it moved since */
  movedItems: Record<number, number>;
  pager: { page: number; totalPages: number; total: number; limit: number; onPage: (page: number) => void };
  handleConfirmMoved: (itemId: number) => void;
  handleFinishCount: () => void;
  handleBackToCount: () => void;
  handleSubmitAudit: () => void;
}

export function PhysicalAuditSheetTab({
  selectedLocation,
  read,
  locationLabel,
  warehouses,
  warehousesFailed,
  onRequestLocationChange,
  nextRef,
  notes,
  setNotes,
  searchQuery,
  setSearchQuery,
  categoryFilter,
  setCategoryFilter,
  categories,
  filteredItems,
  auditedItemsMap,
  submitting,
  errorMsg,
  successMsg,
  handlePhysicalChange,
  handleCountUnitChange,
  reviewing,
  finishing,
  movedItems,
  pager,
  handleConfirmMoved,
  handleFinishCount,
  handleBackToCount,
  handleSubmitAudit
}: PhysicalAuditSheetTabProps) {
  const fieldId = useId();
  const listTop = useRef<HTMLDivElement>(null);
  const auditedCount = Object.keys(auditedItemsMap).length;
  // v10.0.19 (D-11): بی اتصال یا با شماری که عدد نیست، ثبت نهایی غیرفعال است
  const online = useOnlineStatus();
  const phone = usePhoneWidth();
  const hasInvalid = Object.values(auditedItemsMap).some(i => auditCountError(i.physical_stock) !== null);
  const mainButton = (className?: string) => (reviewing
    ? <AuditSubmitButton {...{ auditedCount, submitting: submitting || finishing, online, hasInvalid, className }} hasMoved={Object.keys(movedItems).length > 0} onSubmit={handleSubmitAudit} />
    : <AuditFinishButton {...{ auditedCount, finishing, online, hasInvalid, className }} onFinish={handleFinishCount} />);
  // فهرست انبارها از کش مشترک React Query (همان GET /warehouses، در صفحه خوانده می‌شود)
  useEffect(() => {
    if (!warehousesFailed) return;
    toast.error('خطا در دریافت لیست انبارها');
  }, [warehousesFailed]);

  return (
    // nothing is typed or changed while the book stock of the counted items is being read
    <fieldset disabled={finishing} className="space-y-6 min-w-0 m-0 p-0 border-0">
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 p-4 rounded-xl text-xs font-bold">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-4 rounded-xl text-xs font-bold">
          {successMsg}
        </div>
      )}

      {/* Audit Header Controls */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-xs">
          <div>
            <label htmlFor={`${fieldId}-next-ref`} className="block text-slate-500 font-bold mb-1">شماره ارجاع / سند انبارگردانی:</label>
            <input
              id={`${fieldId}-next-ref`}
              type="text"
              readOnly
              value={nextRef}
              className="w-full p-2.5 bg-slate-100 border border-slate-300 rounded-xl font-mono font-bold text-slate-700"
            />
          </div>

          <div>
            <label htmlFor="audit-sheet-location" className="block text-slate-500 font-bold mb-1">موقعیت انبار جهت شمارش:</label>
            <select
              id="audit-sheet-location"
              value={selectedLocation}
              onChange={(e) => onRequestLocationChange(e.target.value)}
              className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl font-bold outline-none focus:ring-2 focus:ring-blue-500"
            >
              {warehouses.map((w) => (
                <option key={w.id || w.code} value={w.code}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor={`${fieldId}-notes`} className="block text-slate-500 font-bold mb-1">توضیحات و بابت انبارگردانی:</label>
            <input
              id={`${fieldId}-notes`}
              type="text"
              placeholder="مثلاً: انبارگردانی پایان سال، تیم شمارش ۲"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {/* Filter & Mass Actions Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="relative w-full sm:w-auto sm:min-w-[200px]">
              <Search className="absolute right-3 top-2.5 text-slate-400" size={16} />
              <input
                type="text"
                placeholder="جست‌وجوی کد یا نام کالا..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full min-h-11 sm:min-h-0 pl-3 pr-9 py-2 bg-slate-50 border border-slate-300 rounded-xl text-base sm:text-xs outline-none"
              />
            </div>

            <select aria-label="دسته‌بندی"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs outline-none font-medium"
            >
              <option value="">تمام دسته‌بندی‌ها</option>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {reviewing && (
              <button
                type="button"
                onClick={handleBackToCount}
                className="min-h-11 sm:min-h-0 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm sm:text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                بازگشت به شمارش
              </button>
            )}
            {mainButton()}
          </div>
        </div>
        <p className="text-xs leading-relaxed text-slate-500">
          {reviewing
            ? 'فقط کالاهای شمرده‌شده این‌جا هستند و آن‌هایی که مغایرت دارند اول آمده‌اند. موجودی کالایی که شمرده نشده تغییری نمی‌کند.'
            : 'موجودی دفتری تا پایان شمارش نشان داده نمی‌شود. شمارش‌ها با رفتن به صفحه‌های دیگر این فهرست می‌مانند.'}
        </p>
      </div>

      <div ref={listTop} aria-hidden="true" />
      {/* v10.0.19 (D-11): روی گوشی هر کالا یک کارت، از ۷۶۸ پیکسل جدول */}
      {phone && <AuditSheetCardList read={read} items={filteredItems} reviewing={reviewing} movedItems={movedItems} onConfirmMoved={handleConfirmMoved} onChange={handlePhysicalChange} onUnitChange={handleCountUnitChange} />}

      {/* Items Table */}
      {!phone && <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-bold">
                <th className="py-3 px-3 text-center">#</th>
                <th className="py-3 px-3">کد کالا</th>
                <th className="py-3 px-4">نام کالا و دسته‌بندی</th>
                <th className="py-3 px-3 text-center">واحد</th>
                {reviewing && (
                  <th className="py-3 px-3 text-center bg-blue-50 text-blue-900 border-x border-blue-100">
                    موجودی دفتری (موقعیت {locationLabel})
                  </th>
                )}
                <th className="py-3 px-3 text-center bg-emerald-50 text-emerald-900 border-x border-emerald-100 w-48">
                  موجودی فیزیکی واقعی (شمارش‌شده)
                </th>
                {reviewing && <th className="py-3 px-3 text-center">مغایرت انبارگردانی</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredItems.length === 0 ? (
                <ListStateRow colSpan={reviewing ? 7 : 5} read={read} failedTitle="کالاهای شمارش از سرور خوانده نشد" empty="هیچ کالایی برای شمارش فیزیکی یافت نشد." />
              ) : (
                filteredItems.map((item, idx) => (
                  <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 px-3 text-center font-mono text-slate-500">{formatPersianNumber((pager.page - 1) * pager.limit + idx + 1)}</td>
                    <td className="py-3 px-3 font-mono font-bold text-slate-800"><CodeText value={item.code} /></td>
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{item.name}</div>
                      <div className="text-[11px] text-slate-500">{item.category}</div>
                    </td>
                    <td className="py-3 px-3 text-center text-slate-600">{item.unit || 'عدد'}</td>
                    {reviewing && (
                      <td className="py-3 px-3 text-center font-mono font-bold bg-blue-50/40 text-blue-900 border-x border-blue-100">
                        {formatPersianNumber(item.system_stock_computed, 4)}
                      </td>
                    )}
                    <td className="py-3 px-3 bg-emerald-50/40 border-x border-emerald-100">
                      <AuditCountInput item={item} reviewing={reviewing} onChange={handlePhysicalChange} onUnitChange={handleCountUnitChange} />
                      {reviewing && <AuditMovedNote item={item} was={movedItems[item.id]} onConfirm={handleConfirmMoved} />}
                    </td>
                    {reviewing && (
                      <td className="py-3 px-3 text-center font-mono font-bold">
                        <AuditVariance item={item} />
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>}
      <ListPager
        {...pager}
        disabled={finishing}
        // the pager is under fifty items: the next page is counted from its first one
        onPage={page => { pager.onPage(page); listTop.current?.scrollIntoView?.({ block: 'start' }); }}
      />
      {phone && auditedCount > 0 && mainButton('w-full')}
    </fieldset>
  );
}
