import { History, Filter, X, RefreshCw } from 'lucide-react';
import { cn, formatPersianNumber } from '../../utils';
import { CodeText } from '../common/CodeText';
import type { PriceHistoryRow } from '../../lib/items/priceTimeline';
import { DialogLayer } from '../common/DialogLayer';
import { PriceHistoryEntry } from './PriceHistoryEntry';

interface PriceHistoryModalProps {
  historyItem: { id: number; name: string; code: string } | null;
  onClose: () => void;
  /** every price the item ever had, the newest start day first (`GET /items/:id/prices/history`) */
  historyData: PriceHistoryRow[];
  loadingHistory: boolean;
  strategyFilter: string;
  onStrategyFilterChange: (key: string) => void;
  getStrategyCanonicalKey: (title: string) => string | null | undefined;
  formatStrategyDisplayTitle: (title: string) => string;
  /** v12 (request 25): corrects a start day or withdraws a price, with `products.edit_price` */
  canEdit: boolean;
  correcting: boolean;
  onCorrect: (row: PriceHistoryRow, effectiveFrom: string) => Promise<boolean>;
  onWithdraw: (row: PriceHistoryRow) => Promise<boolean>;
}

/**
 * V9 Phase 5.2: مودال تاریخچه سوابق قیمت کالا — استخراج‌شده از PricingPage.
 */
export function PriceHistoryModal({
  historyItem,
  onClose,
  historyData,
  loadingHistory,
  strategyFilter,
  onStrategyFilterChange,
  getStrategyCanonicalKey,
  formatStrategyDisplayTitle,
  canEdit,
  correcting,
  onCorrect,
  onWithdraw,
}: PriceHistoryModalProps) {
  if (!historyItem) return null;

  const filteredHistory = historyData.filter(h => {
    if (strategyFilter === 'all') return true;
    return getStrategyCanonicalKey(h.title) === strategyFilter;
  });

  // Extract distinct strategies present in history
  const distinctStrategiesInHistory: string[] = Array.from(
    new Set(historyData.map(h => formatStrategyDisplayTitle(h.title)))
  );

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
      <DialogLayer onClose={onClose} disabled={correcting} />
      <div className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-slate-100 overflow-hidden animate-in zoom-in duration-150 flex flex-col max-h-[85vh]">
        {/* Modal Header */}
        <div className="p-4 bg-slate-900 text-white flex justify-between items-center shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/30 flex items-center justify-center text-amber-400">
              <History size={18} />
            </div>
            <div>
              <h3 className="font-bold text-sm text-white">
                تاریخچهٔ قیمت، به ترتیب تاریخ شروع
              </h3>
              <p className="text-[11px] text-slate-300 mt-0.5">
                کالا: <strong className="text-indigo-200">{historyItem.name}</strong> (<CodeText value={historyItem.code} />)
              </p>
            </div>
          </div>
          <button aria-label="بستن" onClick={onClose} className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer">
            <X size={20} />
          </button>
        </div>

        {/* Strategy Filter Tabs inside Modal */}
        {distinctStrategiesInHistory.length > 1 && (
          <div className="p-2.5 bg-slate-100 border-b flex items-center gap-1.5 overflow-x-auto shrink-0">
            <span className="text-[11px] font-bold text-slate-600 ml-1 flex items-center gap-1">
              <Filter size={12} />
              سیاست:
            </span>
            <button
              onClick={() => onStrategyFilterChange('all')}
              className={cn(
                "px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer",
                strategyFilter === 'all'
                  ? "bg-slate-900 text-white shadow-xs"
                  : "bg-white text-slate-600 hover:bg-slate-200"
              )}
            >
              همه سیاست‌ها ({formatPersianNumber(historyData.length)})
            </button>
            {distinctStrategiesInHistory.map(st => {
              const canKey = getStrategyCanonicalKey(st);
              const count = historyData.filter(h => getStrategyCanonicalKey(h.title) === canKey).length;
              return (
                <button
                  key={st}
                  onClick={() => onStrategyFilterChange(canKey || '')}
                  className={cn(
                    "px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer",
                    strategyFilter === canKey
                      ? "bg-blue-600 text-white shadow-xs"
                      : "bg-white text-slate-600 hover:bg-slate-200"
                  )}
                >
                  {st} ({formatPersianNumber(count)})
                </button>
              );
            })}
          </div>
        )}

        {/* History List */}
        <div className="p-4 overflow-y-auto space-y-2.5 flex-1">
          {loadingHistory ? (
            <div className="text-center py-10 text-xs text-slate-500 flex flex-col items-center gap-2">
              <RefreshCw size={20} className="animate-spin text-blue-500" />
              در حال دریافت سوابق قیمت کالا...
            </div>
          ) : filteredHistory.length === 0 ? (
            <div className="text-center py-10 text-xs text-slate-500">
              هیچ سابقه قیمتی برای این کالا ثبت نشده است.
            </div>
          ) : (
            <ul className="space-y-2.5">
              {filteredHistory.map(row => (
                <PriceHistoryEntry key={row.id} row={row} canEdit={canEdit} busy={correcting} onCorrect={onCorrect} onWithdraw={onWithdraw} />
              ))}
            </ul>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-3 bg-slate-50 border-t flex justify-between items-center shrink-0">
          <span className="text-[11px] text-slate-500">
            تعداد کل سوابق: {formatPersianNumber(filteredHistory.length)} ردیف
          </span>
          <button onClick={onClose} className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold cursor-pointer transition-colors">
            بستن
          </button>
        </div>
      </div>
    </div>
  );
}

export default PriceHistoryModal;
