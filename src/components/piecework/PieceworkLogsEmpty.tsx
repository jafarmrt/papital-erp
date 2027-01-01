import { CalendarRange } from 'lucide-react';
import { formatPersianCode } from '../../utils';
import { JALALI_MONTH_NAMES } from '../../utils/calendarDate';
import { jalaliMonthRange } from '../../lib/piecework/workLogList';

interface PieceworkLogsEmptyProps {
  /** the period of the list, as Jalali dates; '' is open */
  startDate: string;
  endDate: string;
  /** another filter (colleague, project, status or search) is on too */
  narrowed: boolean;
  onShowAllMonths?: () => void;
}

/** The period of the list in words: the page opens with the current month, so its empty table names the month */
function periodText(startDate: string, endDate: string): string {
  const month = jalaliMonthRange(startDate);
  if (month?.startDate !== startDate || month.endDate !== endDate) return 'در این بازهٔ تاریخ';
  const [year, number] = startDate.split('/');
  return `در ${JALALI_MONTH_NAMES[Number(number) - 1]} ${formatPersianCode(year)}`;
}

/** What stands in the work-log table when nothing matches: the period that is empty, with a way to the other months */
export function PieceworkLogsEmpty({ startDate, endDate, narrowed, onShowAllMonths }: PieceworkLogsEmptyProps) {
  const dated = Boolean(startDate || endDate);
  const said = dated
    ? `${periodText(startDate, endDate)} ${narrowed ? 'کارکردی با این شرط‌های جست‌وجو پیدا نشد.' : 'کارکردی ثبت نشده است.'}`
    : narrowed ? 'هیچ کارکردی با این شرط‌های جست‌وجو پیدا نشد.' : 'هنوز کارکردی ثبت نشده است.';
  return (
    <div className="flex flex-col items-center gap-3 p-8 text-center text-xs text-slate-500 dark:text-slate-300">
      <p>{said}</p>
      {dated && onShowAllMonths && (
        <button
          type="button"
          onClick={onShowAllMonths}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold cursor-pointer"
        >
          <CalendarRange className="w-3.5 h-3.5" aria-hidden="true" />
          همهٔ ماه‌ها
        </button>
      )}
    </div>
  );
}
