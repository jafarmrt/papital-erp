import { ArrowLeftRight, Ban, Eye, Undo2 } from 'lucide-react';
import { formatPersianNumber, formatPersianDate, formatPersianCode } from '../../utils';
import type { DocumentListPager as Pager } from '../../hooks/inventoryAudit/useInventoryAuditQueries';
import { DocumentListPager } from './DocumentListPager';
import { ListStateRow } from '../common/ListState';
import type { ReadState } from '../../lib/readState';

interface WarehouseTransfersListTabProps {
  transfersLoading: boolean;
  /** the read behind the list */
  read: ReadState;
  transfers: any[];
  handleViewTransfer: (docId: number) => void;
  /** v10.0.249 (TD-1130): بی مجوز `warehouse.transfer` / `documents.delete` داده نمی‌شوند و دکمه نیست */
  onOpenTransferModal?: () => void;
  /** v12 (request 10): a transfer of all that is left in a warehouse; like the button above, not given without the permission */
  onReturnAll?: () => void;
  /** v9.0.80 (TD-489): ابطال حواله با مسیر ابطال اسناد */
  onVoidTransfer?: (transfer: { id: number; refNumber?: string }) => void;
  voidingId: number | null;
  /** v9.0.339 (TD-787): صفحه جاری حواله‌ها (۵۰ سند در هر صفحه) */
  pager?: Pager;
}

export function WarehouseTransfersListTab({
  transfersLoading,
  read,
  transfers,
  handleViewTransfer,
  onOpenTransferModal,
  onReturnAll,
  onVoidTransfer,
  voidingId,
  pager
}: WarehouseTransfersListTabProps) {
  const rowOffset = pager ? (pager.page - 1) * pager.pageSize : 0;
  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
      <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="text-blue-600" size={18} />
          <h3 className="font-bold text-slate-800 text-sm">سوابق حواله‌های جابه‌جایی و انتقال بین انبارها</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {onReturnAll && (
        <button
          onClick={onReturnAll}
          className="px-3.5 py-1.5 border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 rounded-xl text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5"
        >
          <Undo2 size={14} />
          برگشت همهٔ مانده
        </button>
        )}
        {onOpenTransferModal && (
        <button
          onClick={onOpenTransferModal}
          className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
        >
          ثبت حواله انتقال جدید
        </button>
        )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-right text-xs">
          <thead>
            <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-bold">
              <th className="py-3 px-3 text-center">#</th>
              <th className="py-3 px-3">شماره حواله</th>
              <th className="py-3 px-3">تاریخ ثبت</th>
              <th className="py-3 px-3">انبار مبدأ</th>
              <th className="py-3 px-3">انبار مقصد</th>
              <th className="py-3 px-3">کاربر ثبت‌کننده</th>
              <th className="py-3 px-4">توضیحات</th>
              <th className="py-3 px-3 text-center">عملیات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {transfersLoading ? (
              <tr>
                <td colSpan={8} className="py-12 text-center text-slate-500 font-medium">
                  در حال بارگذاری سوابق حواله‌های جابه‌جایی انبار...
                </td>
              </tr>
            ) : transfers.length === 0 ? (
              <ListStateRow colSpan={8} read={read} failedTitle="حواله‌های جابه‌جایی از سرور خوانده نشد" empty="هیچ حواله انتقالی ثبت نشده است." />
            ) : (
              transfers.map((t, idx) => (
                <tr key={t.id} className="hover:bg-slate-50 transition-colors">
                  <td className="py-3 px-3 text-center font-mono text-slate-500">{formatPersianNumber(rowOffset + idx + 1)}</td>
                  <td className="py-3 px-3 font-mono font-bold text-blue-600">{formatPersianCode(t.refNumber) || `#${t.id}`}</td>
                  <td className="py-3 px-3 font-mono">{formatPersianDate(t.date)}</td>
                  <td className="py-3 px-3 font-bold text-slate-700">{t.sourceLocation || '-'}</td>
                  <td className="py-3 px-3 font-bold text-slate-700">{t.destinationLocation || '-'}</td>
                  <td className="py-3 px-3 text-slate-600">{t.user || 'انباردار'}</td>
                  <td className="py-3 px-4 text-slate-600">{t.notes || '-'}</td>
                  <td className="py-3 px-3 text-center">
                    <button
                      onClick={() => handleViewTransfer(t.id)}
                      className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1 text-[11px] font-bold"
                    >
                      <Eye size={14} />
                      <span>مشاهده</span>
                    </button>
                    {onVoidTransfer && (
                    <button
                      onClick={() => onVoidTransfer({ id: t.id, refNumber: t.refNumber })}
                      disabled={voidingId !== null}
                      className="mr-1.5 p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1 text-[11px] font-bold disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Ban size={14} />
                      <span>{voidingId === t.id ? 'در حال ابطال...' : 'ابطال'}</span>
                    </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {pager && <DocumentListPager pager={pager} shown={transfers.length} loading={transfersLoading} noun="حواله انتقال" />}
    </div>
  );
}
