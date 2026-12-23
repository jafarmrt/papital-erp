import { ShieldCheck, Layers, AlertTriangle, TrendingDown, DollarSign, Warehouse, Search, Download, RefreshCw, RotateCcw, CheckCircle2, Eye } from 'lucide-react';
import { formatPersianNumber } from '../../utils';
import { CodeText } from '../common/CodeText';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import type { InventoryIntegrityReport, ItemIntegrityAuditResult } from '../../types';
import { integrityStatusLabel, integrityVariance, isIntegrityItemSynchronized } from '../../lib/inventoryAudit/integrityReport';
import { ListStateRow } from '../common/ListState';
import { knownCount, UNKNOWN_NUMBER, type ReadState } from '../../lib/readState';

interface Inventory3WayIntegrityTabProps {
  integrityReport: InventoryIntegrityReport | null;
  integrityLoading: boolean;
  /** the read behind the list */
  read: ReadState;
  integritySearch: string;
  setIntegritySearch: (val: string) => void;
  integrityDiscrepancyOnly: boolean;
  setIntegrityDiscrepancyOnly: (val: boolean) => void;
  filteredIntegrityItems: ItemIntegrityAuditResult[];
  loadIntegrityReport: () => void;
  /** v10.0.249 (TD-1130): بی مجوز `inventory.reconcile` داده نمی‌شود و دکمه‌های بازسازی نیستند */
  onOpenRebuildModal?: (itemId?: number) => void;
  onOpenKardexModal?: (itemId: number) => void;
  onExportExcel: () => void;
}

export function Inventory3WayIntegrityTab({
  integrityReport,
  integrityLoading,
  read,
  integritySearch,
  setIntegritySearch,
  integrityDiscrepancyOnly,
  setIntegrityDiscrepancyOnly,
  filteredIntegrityItems,
  loadIntegrityReport,
  onOpenRebuildModal,
  onOpenKardexModal,
  onExportExcel
}: Inventory3WayIntegrityTabProps) {
  const rial = useRialDisplay();
  const curLbl = rial.label;
  return (
    <div className="space-y-6">
      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Health Score */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>شاخص سلامت انبار</span>
            <ShieldCheck className="text-blue-600" size={18} />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-900 font-mono">
              {read.known ? `${formatPersianNumber(integrityReport?.summary?.healthScorePercentage ?? 100)}٪` : UNKNOWN_NUMBER}
            </span>
            <span className="text-xs text-slate-500 font-medium">انطباق ریاضی</span>
          </div>
          <div className="w-full bg-slate-100 rounded-full h-1.5 mt-2 overflow-hidden">
            <div 
              className={`h-1.5 rounded-full ${
                (integrityReport?.summary?.healthScorePercentage ?? 100) >= 95 
                  ? 'bg-emerald-500' 
                  : (integrityReport?.summary?.healthScorePercentage ?? 100) >= 80 
                    ? 'bg-amber-500' 
                    : 'bg-rose-500'
              }`}
              style={{ width: `${read.known ? integrityReport?.summary?.healthScorePercentage ?? 100 : 0}%` }}
            />
          </div>
        </div>

        {/* Total Items & Synchronized */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>کالاهای انبار</span>
            <Layers className="text-slate-600" size={18} />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-900 font-mono">
              {knownCount(read, integrityReport?.summary?.totalItems || 0)}
            </span>
            <span className="text-xs text-emerald-600 font-bold">
              {knownCount(read, integrityReport?.summary?.synchronizedItems || 0)} منطبق
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">تطبیق داده شده در ۳ لایه</p>
        </div>

        {/* Discrepancies Alert */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>مغایرت‌های شناسایی‌شده</span>
            <AlertTriangle className={(integrityReport?.summary?.discrepancyItems ?? 0) > 0 ? "text-amber-500" : "text-slate-400"} size={18} />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className={`text-2xl font-black font-mono ${(integrityReport?.summary?.discrepancyItems ?? 0) > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
              {knownCount(read, integrityReport?.summary?.discrepancyItems || 0)}
            </span>
            <span className="text-xs text-slate-500">قلم کالا</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">اختلاف موجودی کالا با گردش فاکتورها یا انبارها</p>
        </div>

        {/* Negative Stocks Alert */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>موجودی منفی در انبار</span>
            <TrendingDown className={(integrityReport?.summary?.negativeStockItems ?? 0) > 0 ? "text-rose-500" : "text-slate-400"} size={18} />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className={`text-2xl font-black font-mono ${(integrityReport?.summary?.negativeStockItems ?? 0) > 0 ? 'text-rose-600' : 'text-slate-800'}`}>
              {knownCount(read, integrityReport?.summary?.negativeStockItems || 0)}
            </span>
            <span className="text-xs text-slate-500">قلم بحرانی</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">نیاز به تسویه و اصلاح کاردکس</p>
        </div>

        {/* Inventory Valuation */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>ارزش موجودی انبار</span>
            <DollarSign className="text-emerald-600" size={18} />
          </div>
          <div className="mt-3">
            <div className="text-lg font-black text-slate-900 font-mono truncate">
              {read.known ? rial.number(integrityReport?.summary?.totalInventoryValuationStored || 0) : UNKNOWN_NUMBER}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">{`${curLbl} (بر پایه میانگین موزون بها)`}</div>
          </div>
        </div>
      </div>

      {/* Warehouses Breakdown Banner */}
      <div className="bg-slate-900 text-white rounded-2xl p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 font-bold text-slate-200">
            <Warehouse size={18} className="text-blue-400" />
            <span className="text-sm">توزیع موجودی در انبارها و انطباق با کاردکس</span>
          </div>
          <span className="text-slate-400 text-xs">
            تعداد انبارهای فعال: {knownCount(read, integrityReport?.warehouses?.length || 0)}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {(Array.isArray(integrityReport?.warehouses) ? integrityReport.warehouses : []).map((wh) => {
            const isBalanced = Math.abs(wh.variance) < 0.0001;
            return (
              <div key={wh.code} className="bg-slate-800/90 border border-slate-700/60 p-3 rounded-xl text-xs space-y-1.5">
                <div className="flex justify-between items-center text-slate-200 font-bold">
                  <span>{wh.name}</span>
                  {isBalanced ? (
                    <span className="text-emerald-400 text-[10px] bg-emerald-950/80 border border-emerald-800 px-1.5 py-0.5 rounded font-bold">
                      ✓ همگام
                    </span>
                  ) : (
                    <span className="text-amber-400 text-[10px] bg-amber-950/80 border border-amber-800 px-1.5 py-0.5 rounded font-mono font-bold">
                      مغایرت: {formatPersianNumber(wh.variance)}
                    </span>
                  )}
                </div>
                <div className="flex justify-between items-center text-slate-400 text-[11px]">
                  <span>موجودی در انبار:</span>
                  <span className="font-mono text-slate-200 font-bold">{formatPersianNumber(wh.totalStockJsonb)}</span>
                </div>
                <div className="flex justify-between items-center text-slate-400 text-[11px]">
                  <span>گردش کاردکس:</span>
                  <span className="font-mono text-slate-200">{formatPersianNumber(wh.totalStockLedger)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          {/* Search */}
          <div className="relative min-w-[220px]">
            <Search className="absolute right-3 top-2.5 text-slate-400" size={16} />
            <input
              type="text"
              placeholder="جست‌وجو بر اساس نام، کد یا دسته‌بندی کالا..."
              value={integritySearch}
              onChange={(e) => setIntegritySearch(e.target.value)}
              className="w-full pl-3 pr-9 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Discrepancy Toggle */}
          <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700 bg-slate-100 px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-200 transition-colors">
            <input
              type="checkbox"
              checked={integrityDiscrepancyOnly}
              onChange={(e) => setIntegrityDiscrepancyOnly(e.target.checked)}
              className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
            />
            <span>فقط نمایش اقلام دارای مغایرت</span>
          </label>
        </div>

        <div className="flex items-center gap-2">
          {onOpenRebuildModal && (
          <button
            onClick={() => onOpenRebuildModal()}
            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
            title="همگام‌سازی و بازسازی موجودی کالاها بر مبنای کاردکس"
          >
            <RotateCcw size={15} />
            <span>بازسازی موجودی از کاردکس</span>
          </button>
          )}

          <button
            onClick={onExportExcel}
            className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Download size={15} />
            <span>خروجی اکسل</span>
          </button>

          <button
            onClick={loadIntegrityReport}
            className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <RefreshCw size={15} className={integrityLoading ? "animate-spin" : ""} />
            <span>به‌روزرسانی</span>
          </button>
        </div>
      </div>

      {/* Main Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-700 font-bold">
                <th className="py-3 px-3 text-center">ردیف</th>
                <th className="py-3 px-3">کد کالا</th>
                <th className="py-3 px-4">نام کالا و دسته‌بندی</th>
                <th className="py-3 px-3 text-center">واحد</th>
                <th className="py-3 px-3 text-center bg-blue-50/60 text-blue-900 border-x border-blue-100">
                  موجودی کل کالا
                </th>
                <th className="py-3 px-3 text-center bg-indigo-50/60 text-indigo-900 border-x border-indigo-100">
                  مجموع موجودی انبارها
                </th>
                <th className="py-3 px-3 text-center bg-amber-50/60 text-amber-900 border-x border-amber-100">
                  مانده گردش کاردکس
                </th>
                <th className="py-3 px-3 text-center">مغایرت مقداری</th>
                <th className="py-3 px-3 text-center">{`میانگین موزون بها (${curLbl})`}</th>
                <th className="py-3 px-3 text-center">وضعیت انطباق</th>
                <th className="py-3 px-3 text-center">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {integrityLoading ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400 font-medium">
                    <RefreshCw className="animate-spin inline-block mr-2" size={16} />
                    در حال ممیزی و محاسبات تطبیقی انبار و کاردکس...
                  </td>
                </tr>
              ) : filteredIntegrityItems.length === 0 ? (
                <ListStateRow colSpan={11} read={read} failedTitle="بررسی تطبیق موجودی از سرور خوانده نشد" empty={(
                  <div className="py-12 text-center">
                    {integrityDiscrepancyOnly && (integrityReport?.summary?.discrepancyItems || 0) === 0 ? (
                      <div className="flex flex-col items-center justify-center gap-2 text-emerald-700">
                        <CheckCircle2 size={36} className="text-emerald-600" />
                        <span className="font-bold text-sm">تمام موجودی‌ها کاملاً تراز و منطبق هستند</span>
                        <p className="text-xs text-slate-500 max-w-md">
                          هیچ‌گونه مغایرتی بین موجودی کل کالاها، مجموع انبارها و کاردکس فاکتورها وجود ندارد.
                        </p>
                      </div>
                    ) : (
                      <span className="text-slate-400 font-medium">هیچ کالایی با پالایش انتخابی یافت نشد.</span>
                    )}
                  </div>
                )} />
              ) : (
                filteredIntegrityItems.map((item, idx) => {
                  const synchronized = isIntegrityItemSynchronized(item);
                  const hasDiscrepancy = !synchronized;
                  const isNegative = item.scalarCurrentStock < 0 || item.kardexNetBalance < 0;
                  const variance = integrityVariance(item);
                  const wacMismatch = item.discrepancies.includes('kardex_wac_mismatch');
                  const statusLabel = integrityStatusLabel(item);
                  const statusTitle = item.anomalyDetails.join(' ');

                  return (
                    <tr 
                      key={item.itemId} 
                      className={`hover:bg-slate-50 transition-colors ${
                        hasDiscrepancy ? 'bg-amber-50/30' : ''
                      } ${isNegative ? 'bg-rose-50/30' : ''}`}
                    >
                      <td className="py-3 px-3 text-center font-mono text-slate-400">{formatPersianNumber(idx + 1)}</td>
                      <td className="py-3 px-3 font-mono font-bold text-slate-800"><CodeText value={item.itemCode} /></td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{item.itemName}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{item.category}</div>
                      </td>
                      <td className="py-3 px-3 text-center text-slate-600">{item.unit || 'عدد'}</td>

                      {/* Current Stock */}
                      <td className="py-3 px-3 text-center font-mono font-bold bg-blue-50/30 border-x border-blue-100 text-blue-900">
                        {formatPersianNumber(item.scalarCurrentStock)}
                      </td>

                      {/* Warehouse Sum */}
                      <td className="py-3 px-3 text-center font-mono font-bold bg-indigo-50/30 border-x border-indigo-100 text-indigo-900">
                        {formatPersianNumber(item.whStocksSum)}
                      </td>

                      {/* Ledger Stock */}
                      <td className="py-3 px-3 text-center font-mono font-bold bg-amber-50/30 border-x border-amber-100 text-amber-900">
                        {formatPersianNumber(item.kardexNetBalance)}
                        <div className="text-[10px] text-slate-400 font-normal">(ورود {formatPersianNumber(item.kardexTotalIn)}، خروج {formatPersianNumber(item.kardexTotalOut)})</div>
                      </td>

                      {/* Variance */}
                      <td className="py-3 px-3 text-center font-mono font-bold">
                        {variance === 0 ? (
                          <span className="text-slate-400">۰</span>
                        ) : (
                          <span className="text-rose-600 dir-ltr inline-block">
                            {variance > 0 ? `+${formatPersianNumber(variance)}` : formatPersianNumber(variance)}
                          </span>
                        )}
                      </td>

                      {/* WAC */}
                      <td className="py-3 px-3 text-center font-mono text-slate-700">
                        <div>{rial.number(item.recordedWac)}</div>
                        {wacMismatch && (
                          <div className="text-[10px] text-amber-600" title="بازپخش کاردکس">
                            بازپخش کاردکس: {rial.number(item.computedWac)}
                          </div>
                        )}
                      </td>

                      {/* Status Badge */}
                      <td className="py-3 px-3 text-center">
                        {synchronized ? (
                          <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 text-[11px] font-bold px-2 py-0.5 rounded-full">
                            <CheckCircle2 size={13} />
                            <span>{statusLabel}</span>
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${isNegative || variance < 0 ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}
                            title={statusTitle}
                          >
                            <AlertTriangle size={13} />
                            <span>{statusLabel}</span>
                          </span>
                        )}
                      </td>

                      {/* Action */}
                      <td className="py-3 px-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          {onOpenKardexModal && (
                            <button
                              onClick={() => onOpenKardexModal(item.itemId)}
                              className="p-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg transition-colors cursor-pointer"
                              title="مشاهده کاردکس تفصیلی کالا"
                            >
                              <Eye size={13} />
                            </button>
                          )}
                          {onOpenRebuildModal && (
                          <button
                            onClick={() => onOpenRebuildModal(item.itemId)}
                            className="px-2 py-1 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                            title="بازسازی کاردکس و همگام‌سازی مانده"
                          >
                            <RotateCcw size={12} />
                            <span>بازسازی</span>
                          </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
