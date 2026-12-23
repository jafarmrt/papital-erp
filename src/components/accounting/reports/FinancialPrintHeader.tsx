import { ReportPrintHeader } from '../../reports/ReportPrintHeader';
import { formatCurrencyLabel, formatPersianDate, formatPersianNumber } from '../../../utils';

/**
 * Full review, package 9: the printed heading of the financial reports, the same as the management reports'. The period is
 * the one the report was read for, not what is typed in the date fields since.
 */

export const TRIAL_LEVEL_LABELS = {
  all: '۴ سطح درختی جامع',
  group: 'سطح ۱: گروه',
  general: 'سطح ۲: کل',
  subsidiary: 'سطح ۳: معین',
  detailed: 'سطح ۴: تفصیلی',
} as const;

export interface ReportPeriod { startDate: string; endDate: string }

export function periodText({ startDate, endDate }: ReportPeriod): string {
  return `${startDate ? formatPersianDate(startDate) : 'آغاز دفاتر'} تا ${endDate ? formatPersianDate(endDate) : 'امروز'}`;
}

type Meta = Array<[string, string]>;
const unit = (currency = 'IRR'): Meta => [['مبلغ‌ها', formatCurrencyLabel(currency)]];
const closing = (included: boolean): Meta => (included ? [['اسناد اختتامیه', 'شمرده شده‌اند']] : []);

interface TrialBalancePrintHeaderProps {
  columns: string;
  level: keyof typeof TRIAL_LEVEL_LABELS;
  period: ReportPeriod;
  includeClosing: boolean;
  search: string;
}

export function TrialBalancePrintHeader({ columns, level, period, includeClosing, search }: TrialBalancePrintHeaderProps) {
  return (
    <ReportPrintHeader
      title={`تراز آزمایشی ${formatPersianNumber(columns)} ستونی حساب‌ها`}
      wide={columns !== '2'}
      meta={[
        ['دوره', periodText(period)], ['سطح گزارش', TRIAL_LEVEL_LABELS[level]], ...unit(), ...closing(includeClosing),
        ...(search.trim() ? [['فقط ردیف‌های', `«${search.trim()}»؛ جمع‌ها از همه ردیف‌هاست`]] as Meta : []),
      ]}
    />
  );
}

export function PeriodPrintHeader({ title, period, includeClosing = false, wide }: { title: string; period: ReportPeriod; includeClosing?: boolean; wide?: boolean }) {
  return <ReportPrintHeader title={title} wide={wide} meta={[['دوره', periodText(period)], ...unit(), ...closing(includeClosing)]} />;
}

export function AsOfPrintHeader({ title, asOfDate, includeClosing, currency }: { title: string; asOfDate: string; includeClosing: boolean; currency?: string }) {
  return <ReportPrintHeader title={title} meta={[['تا تاریخ', asOfDate ? formatPersianDate(asOfDate) : 'امروز'], ...unit(currency), ...closing(includeClosing)]} />;
}
