import { X } from 'lucide-react';
import { useSellerMonthQuery } from '../../hooks/queries/useSalesCommissionQueries';
import { readStateOf } from '../../lib/readState';
import { JALALI_MONTH_NAMES } from '../../utils/calendarDate';
import { toPersianDigits } from '../../utils/persianNumber';
import { DialogLayer } from '../common/DialogLayer';
import { ListState, ReadNotice } from '../common/ListState';
import { SellerMonthPanel } from './SellerMonthPanel';

/** The invoices behind the numbers of one seller in a month */
export function SellerMonthModal({ personnelId, fullName, year, month, onClose }: { personnelId: number; fullName: string; year: number; month: number; onClose: () => void }) {
  const query = useSellerMonthQuery(personnelId, year, month);
  const read = readStateOf(query);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="seller-month-title" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 z-50" dir="rtl">
      <DialogLayer onClose={onClose} />
      <div className="bg-slate-50 dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between shrink-0">
          <h2 id="seller-month-title" className="text-sm font-black text-slate-900 dark:text-white">{`پورسانت ${fullName}، ${JALALI_MONTH_NAMES[month - 1]} ${toPersianDigits(String(year))}`}</h2>
          <button type="button" onClick={onClose} aria-label="بستن" className="p-1.5 hover:bg-slate-200 text-slate-500 rounded-full cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 overflow-y-auto">
          {query.data ? <><ReadNotice read={read} title="این عددها تازه نشد" /><SellerMonthPanel detail={query.data} /></>
            : <ListState read={read} failedTitle="پورسانت این فروشنده خوانده نشد" empty="" />}
        </div>
      </div>
    </div>
  );
}
