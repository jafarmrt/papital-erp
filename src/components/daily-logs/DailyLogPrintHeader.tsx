import type { useDailyLogs } from '../../hooks/useDailyLogs';
import { formatPersianNumber, getTodayJalaliDate, toPersianDigits } from '../../utils';
import { knownCount } from '../../lib/readState';
import { ReportPrintHeader } from '../reports/ReportPrintHeader';

const TAB_LABELS: Record<string, string> = { all: 'همه گزارش‌های مجاز', mine: 'گزارش‌های من', mentioned: 'اشاره‌شده به من' };
const WORK_MODE_LABELS: Record<string, string> = { onsite: 'حضوری', remote: 'دورکاری' };

type DailyLogs = ReturnType<typeof useDailyLogs>;

/** what the list on screen holds: its tab and filters, and which rows of how many */
function listMeta(dl: DailyLogs): Array<[string, string]> {
  const first = (dl.page - 1) * dl.limit + 1;
  const range = dl.total > dl.limit ? `${formatPersianNumber(first)} تا ${formatPersianNumber(Math.min(dl.page * dl.limit, dl.total))} از ` : '';
  return [
    ['بخش', TAB_LABELS[dl.activeTab] ?? ''],
    ['تاریخ', dl.selectedDateFilter ? toPersianDigits(dl.selectedDateFilter) : 'همه تاریخ‌ها'],
    ...(dl.selectedWorkMode ? [['حالت کاری', WORK_MODE_LABELS[dl.selectedWorkMode] ?? dl.selectedWorkMode] as [string, string]] : []),
    ...(dl.searchQuery.trim() ? [['جست‌وجو', `«${dl.searchQuery.trim()}»`] as [string, string]] : []),
    ['گزارش‌ها', `${range}${knownCount(dl.logsRead, dl.total)} مورد`],
  ];
}

function summaryMeta(dl: DailyLogs): Array<[string, string]> {
  const person = dl.systemUsers.find(u => String(u.id) === String(dl.summarySelectedUserId));
  return [
    dl.summaryMode === 'daily' ? ['روز', toPersianDigits(dl.summaryDateFilter || getTodayJalaliDate())] : ['ماه', toPersianDigits(`${dl.summaryYear}/${dl.summaryMonth}`)],
    ['همکار', person ? person.full_name || person.username || '' : 'همه همکاران'],
    ['گزارش‌ها', `${knownCount(dl.summaryRead, dl.summaryReportData?.total_logs_count ?? 0)} مورد`],
  ];
}

/** Full review, package 9: the printed heading of the daily work logs; the filters themselves stay off the paper */
export function DailyLogPrintHeader({ dl }: { dl: DailyLogs }) {
  return dl.activeTab === 'summary'
    ? <ReportPrintHeader title="گزارش تجمیعی کارکرد روزانه" meta={summaryMeta(dl)} />
    : <ReportPrintHeader title="گزارش کارکرد و فعالیت‌های روزانه" meta={listMeta(dl)} />;
}
