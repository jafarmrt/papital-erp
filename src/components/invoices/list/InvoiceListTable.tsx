import type { InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import type { InvoiceListActions } from '../../../hooks/invoices/useInvoiceListActions';
import type { ReadState } from '../../../lib/readState';
import { ListStateRow, ReadNotice, REFRESH_FAILED_TITLE } from '../../common/ListState';
import { InvoiceListRow } from './InvoiceListRow';

interface InvoiceListTableProps {
  safeDocs: InvoiceListDocument[];
  loading: boolean;
  actions: InvoiceListActions;
  read: ReadState;
}

/** TD-080 (بخش ۳): جدول لیست اسناد (پوشش بارگذاری، سرستون‌ها، ردیف‌ها و پیام خالی) */
export function InvoiceListTable({ safeDocs, loading, actions, read }: InvoiceListTableProps) {
  return (
    <div className="flex-1 overflow-auto relative min-h-[340px]">
      {loading && read.known && (
        <div className="absolute inset-0 bg-white/70 backdrop-blur-[1px] z-10 flex items-center justify-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
        </div>
      )}
      {safeDocs.length > 0 && <ReadNotice read={read} title={REFRESH_FAILED_TITLE} className="m-3" />}
      <table className="w-full text-xs text-right phone-cards">
        <thead className="bg-slate-100/80 text-slate-700 border-b border-slate-200 sticky top-0 z-0 text-[11px] font-bold">
          <tr>
            <th className="p-3 w-28">شماره سند</th>
            <th className="p-3">نوع سند و ماهیت</th>
            <th className="p-3">وضعیت</th>
            <th className="p-3">تاریخ ثبت</th>
            <th className="p-3">طرف حساب (تامین‌کننده / خریدار)</th>
            <th className="p-3 text-center">تعداد و اقلام</th>
            <th className="p-3">ارزش کل / مبلغ سند</th>
            <th className="p-3">وضعیت تسویه</th>
            <th className="p-3 w-1/5">توضیحات و یادداشت</th>
            <th className="p-3 text-center w-36">عملیات</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-xs">
          {safeDocs.map(doc => (
            <InvoiceListRow key={doc.id} doc={doc} actions={actions} />
          ))}
          {safeDocs.length === 0 && (
            <ListStateRow colSpan={10} read={read} failedTitle="فهرست اسناد از سرور خوانده نشد" empty="سندی مطابق شرط‌های جست‌وجو یافت نشد." />
          )}
        </tbody>
      </table>
    </div>
  );
}
