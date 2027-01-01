import { useId } from 'react';
import { FileText, RefreshCw } from 'lucide-react';
import { knownCount, type ReadState } from '../../../lib/readState';
import { PageHeader } from '../../common/PageHeader';
import { HEADER_BUTTON } from '../../common/pageHeaderStyles';

interface InvoiceListHeaderProps {
  totalItems: number;
  read: ReadState;
  loading: boolean;
  loadData: () => void;
  pageSize: number;
  setPageSize: (size: number) => void;
}

/** TD-080 (بخش ۳): سرصفحه فهرست اسناد (تعداد کل، بارگذاری مجدد، تعداد ردیف هر صفحه) */
export function InvoiceListHeader({ totalItems, read, loading, loadData, pageSize, setPageSize }: InvoiceListHeaderProps) {
  const fieldId = useId();
  return (
    <PageHeader icon={FileText} title="فهرست اسناد و فاکتورها"
      badge={(
        <span className="text-xs bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-full font-bold border border-slate-200">
          {knownCount(read, totalItems)} سند ثبت‌شده
        </span>
      )}
      description="مشاهده، پیگیری و گزارش‌گیری عددی و ریالی همه اسناد خرید، فروش و انبارداری"
      actions={(
        <>
          <button type="button" onClick={loadData} title="بارگذاری مجدد" aria-label="بارگذاری مجدد" className={HEADER_BUTTON}>
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
          <div className="flex items-center gap-2">
            <label htmlFor={`${fieldId}-page-size`} className="text-xs text-slate-600 font-medium">نمایش:</label>
            <select
              id={`${fieldId}-page-size`}
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:ring-2 focus:ring-blue-500 font-medium"
            >
              <option value={25}>۲۵ ردیف</option>
              <option value={50}>۵۰ ردیف</option>
              <option value={100}>۱۰۰ ردیف</option>
            </select>
          </div>
        </>
      )} />
  );
}
