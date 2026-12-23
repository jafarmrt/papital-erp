import { RefreshCw, FileText, AlertTriangle, CheckCircle2, Clock, ShoppingCart } from 'lucide-react';
import { formatPersianNumber, codeInText } from '../../utils';
import { CodeText } from '../common/CodeText';
import { useShownRial } from '../../contexts/RialDisplayContext';
import { PurchaseRequisition, PurchaseRequisitionItemRow } from '../../types';
import { PillBadge, type PillBadgeVariant, type PillBadgeVariants } from '../common/PillBadge';

// v7.0.86 (TD-108): نشان اولویت و وضعیت ساده‌شده درخواست خرید در صندوق تایید
const PREVIEW_PRIORITY_BADGES: PillBadgeVariants = {
  urgent: { label: 'اولویت فوری', icon: AlertTriangle, iconClassName: 'w-3 h-3', className: 'px-2 py-0.5 bg-rose-500 text-white font-black rounded text-[10px] flex items-center gap-1 animate-pulse' },
  high: { label: 'اولویت زیاد', className: 'px-2 py-0.5 bg-amber-500 text-slate-950 font-bold rounded text-[10px]' },
  low: { label: 'اولویت کم', className: 'px-2 py-0.5 bg-slate-200 dark:bg-gray-700 text-slate-700 dark:text-gray-300 font-bold rounded text-[10px]' },
};
const PREVIEW_PRIORITY_FALLBACK: PillBadgeVariant = { label: 'اولویت عادی', className: 'px-2 py-0.5 bg-blue-100 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300 font-bold rounded text-[10px]' };

const PREVIEW_STATUS_BASE = 'px-2 py-0.5 font-bold rounded text-[10px]';
const previewOrdered: PillBadgeVariant = { label: 'تایید شده (در حال خرید)', icon: ShoppingCart, iconClassName: 'w-3 h-3', className: `${PREVIEW_STATUS_BASE} bg-blue-100 text-blue-900 dark:bg-blue-950/40 dark:text-blue-300 flex items-center gap-1` };
const previewReceived: PillBadgeVariant = { label: 'خرید و تحویل انبار شده', icon: CheckCircle2, iconClassName: 'w-3 h-3', className: `${PREVIEW_STATUS_BASE} bg-emerald-100 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300 flex items-center gap-1` };
const previewRejected: PillBadgeVariant = { label: 'رد شده / لغو', className: `${PREVIEW_STATUS_BASE} bg-rose-100 text-rose-900 dark:bg-rose-950/40 dark:text-rose-300` };
const PREVIEW_STATUS_BADGES: PillBadgeVariants = {
  ordered: previewOrdered, in_progress: previewOrdered, approved: previewOrdered,
  received: previewReceived, completed: previewReceived,
  rejected: previewRejected, cancelled: previewRejected,
};
const PREVIEW_STATUS_PENDING: PillBadgeVariant = { label: 'در انتظار بررسی و تایید', icon: Clock, iconClassName: 'w-3 h-3', className: `${PREVIEW_STATUS_BASE} bg-amber-100 text-amber-900 dark:bg-amber-950/40 dark:text-amber-300 flex items-center gap-1` };

interface RequisitionDetailsPreviewProps {
  requisition: PurchaseRequisition | null;
  isLoading: boolean;
}

export function RequisitionDetailsPreview({ requisition, isLoading }: RequisitionDetailsPreviewProps) {
  // v11 phase 6.3 (U3): the estimates (stored in rial) in the display unit, with the unit named; before, a bare figure
  const rial = useShownRial();
  if (isLoading) {
    return (
      <div className="p-8 text-center text-xs text-slate-500 dark:text-gray-400 flex flex-col items-center justify-center gap-2.5">
        <RefreshCw className="w-5 h-5 animate-spin text-amber-500" />
        <span>در حال بارگذاری مشخصات و اقلام درخواست خرید...</span>
      </div>
    );
  }

  if (!requisition) {
    return (
      <div className="p-6 text-center text-xs text-slate-500 dark:text-gray-400 bg-slate-50 dark:bg-gray-800 rounded-xl border border-slate-200 dark:border-gray-700">
        اطلاعات این درخواست خرید در دسترس نیست یا یافت نشد.
      </div>
    );
  }

  const items: PurchaseRequisitionItemRow[] = Array.isArray(requisition.items) ? requisition.items : [];
  const calculatedTotal = items.reduce((s, i) => s + (Number(i.requestedQty || 0) * Number(i.unitPriceEstimate || 0)), 0);
  const totalAmount = Number(requisition.totalEstimatedAmount || 0) || calculatedTotal;

  return (
    <div className="p-3.5 space-y-3 font-farsi">
      {/* Overview Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-white dark:bg-gray-800 p-3 rounded-xl border border-slate-200 dark:border-gray-700 shadow-2xs">
        <div>
          <div className="text-slate-400 dark:text-gray-400 text-[10px]">کد درخواست خرید:</div>
          <div className="font-mono font-bold text-slate-800 dark:text-gray-200 mt-0.5 flex items-center gap-1">
            <FileText className="w-3.5 h-3.5 text-amber-500" />
            <span><CodeText value={requisition.code} /></span>
          </div>
        </div>
        <div>
          <div className="text-slate-400 dark:text-gray-400 text-[10px]">پروژه یا کارگاه:</div>
          <div className="font-bold text-slate-800 dark:text-gray-200 mt-0.5 truncate" title={requisition.projectName || 'عمومی'}>
            {requisition.projectName ? `${requisition.projectName} (${codeInText(requisition.projectCode) || ''})` : 'عمومی / کارگاهی'}
          </div>
        </div>
        <div>
          <div className="text-slate-400 dark:text-gray-400 text-[10px]">درخواست‌کننده:</div>
          <div className="font-bold text-slate-800 dark:text-gray-200 mt-0.5 truncate">
            {requisition.requestedByName || 'نامشخص'}
          </div>
        </div>
        <div>
          <div className="text-slate-400 dark:text-gray-400 text-[10px]">برآورد کل هزینه:</div>
          <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
            {totalAmount > 0 ? rial.amount(totalAmount) : 'تعیین نشده'}
          </div>
        </div>
      </div>

      {/* Sub-header with Title, Priority and Status */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-slate-800 dark:text-gray-200">
            عنوان درخواست: <strong className="text-blue-700 dark:text-blue-400">{requisition.title}</strong>
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <PillBadge variants={PREVIEW_PRIORITY_BADGES} value={requisition.priority} fallback={PREVIEW_PRIORITY_FALLBACK} />
          <PillBadge variants={PREVIEW_STATUS_BADGES} value={requisition.status} fallback={PREVIEW_STATUS_PENDING} />
        </div>
      </div>

      {/* Items Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800">
        <table className="w-full text-right text-xs">
          <thead className="bg-slate-50 dark:bg-gray-700/60 text-slate-700 dark:text-gray-300 font-bold border-b border-slate-200 dark:border-gray-700">
            <tr>
              <th className="p-2.5 w-10 text-center">#</th>
              <th className="p-2.5">نام کالا / مواد اولیه مورد نیاز</th>
              <th className="p-2.5 text-center">تعداد / مقدار</th>
              <th className="p-2.5 text-center">موجودی فعلی انبار</th>
              <th className="p-2.5 text-left">برآورد قیمت واحد ({rial.label})</th>
              <th className="p-2.5 text-left">مجموع برآورد ({rial.label})</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-gray-700/60">
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-4 text-center text-slate-400 dark:text-gray-500">
                  هیچ ردیف کالایی در این درخواست ثبت نشده است.
                </td>
              </tr>
            ) : (
              items.map((item, idx) => {
                const qty = Number(item.requestedQty || 0);
                const unitPrice = Number(item.unitPriceEstimate || 0);
                const rowTotal = qty * unitPrice;

                return (
                  <tr key={item.id || idx} className="hover:bg-slate-50/70 dark:hover:bg-gray-700/40 transition-colors">
                    <td className="p-2.5 text-center font-mono font-bold text-slate-400 dark:text-gray-500">
                      {formatPersianNumber(idx + 1)}
                    </td>
                    <td className="p-2.5 font-bold text-slate-900 dark:text-gray-100">
                      <div>
                        <span>{item.itemName}</span>
                        {item.itemCode && (
                          <span className="font-mono text-[11px] text-slate-500 dark:text-gray-400 mr-1.5 font-normal">
                            [<CodeText value={item.itemCode} />]
                          </span>
                        )}
                      </div>
                      {item.notes && (
                        <div className="text-[10px] text-slate-500 dark:text-gray-400 font-normal mt-0.5">
                          نکته: {item.notes}
                        </div>
                      )}
                    </td>
                    <td className="p-2.5 text-center font-mono font-bold text-slate-800 dark:text-gray-200">
                      {formatPersianNumber(qty)} {item.unit || 'عدد'}
                    </td>
                    <td className="p-2.5 text-center font-mono">
                      {item.currentStock !== undefined && item.currentStock !== null ? (
                        <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          Number(item.currentStock) <= 0 
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300' 
                            : 'bg-slate-100 text-slate-700 dark:bg-gray-700 dark:text-gray-300'
                        }`}>
                          {formatPersianNumber(item.currentStock)} {item.unit || 'عدد'}
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[11px]">نامشخص</span>
                      )}
                    </td>
                    <td className="p-2.5 text-left font-mono text-slate-700 dark:text-gray-300">
                      {unitPrice > 0 ? rial.number(unitPrice) : '-'}
                    </td>
                    <td className="p-2.5 text-left font-mono font-bold text-emerald-700 dark:text-emerald-400">
                      {rowTotal > 0 ? rial.number(rowTotal) : '-'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Description / Workshop Notes */}
      {(requisition.notes || (requisition as any).description) && (
        <div className="p-3 bg-amber-50/60 dark:bg-amber-950/20 rounded-xl border border-amber-200/70 dark:border-amber-900/40 text-xs">
          <div className="font-bold text-amber-900 dark:text-amber-300 mb-1">
            یادداشت و دستورالعمل درخواست‌کننده:
          </div>
          <p className="text-slate-700 dark:text-gray-300 leading-relaxed">
            {requisition.notes || (requisition as any).description}
          </p>
        </div>
      )}
    </div>
  );
}

export default RequisitionDetailsPreview;
