import { ReportPrintHeader } from '../../reports/ReportPrintHeader';
import { codeInText, formatCurrencyLabel, formatPersianDate, formatPersianNumber } from '../../../utils';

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
const unit = (): Meta => [['مبلغ‌ها', formatCurrencyLabel('IRR')]];
const closing = (included: boolean): Meta => (included ? [['اسناد اختتامیه', 'شمرده شده‌اند']] : []);
/** v12: a report read «با پیش‌نویس‌ها» says on paper that it is no official one */
export const draftPreviewMeta = (included: boolean): Meta => (included ? [['پیش‌نمایش', 'سندهای پیش‌نویس هم شمرده شده‌اند']] : []);

interface TrialBalancePrintHeaderProps {
  columns: string;
  level: keyof typeof TRIAL_LEVEL_LABELS;
  period: ReportPeriod;
  includeClosing: boolean;
  includeDrafts?: boolean;
  search: string;
}

export function TrialBalancePrintHeader({ columns, level, period, includeClosing, includeDrafts = false, search }: TrialBalancePrintHeaderProps) {
  return (
    <ReportPrintHeader
      title={`تراز آزمایشی ${formatPersianNumber(columns)} ستونی حساب‌ها`}
      wide={columns !== '2'}
      meta={[
        ['دوره', periodText(period)], ['سطح گزارش', TRIAL_LEVEL_LABELS[level]], ...unit(), ...closing(includeClosing), ...draftPreviewMeta(includeDrafts),
        ...(search.trim() ? [['فقط ردیف‌های', `«${search.trim()}»؛ جمع‌ها از همه ردیف‌هاست`]] as Meta : []),
      ]}
    />
  );
}

interface PeriodPrintHeaderProps {
  title: string;
  period: ReportPeriod;
  includeClosing?: boolean;
  includeDrafts?: boolean;
  wide?: boolean;
  /** the account of the rows, for the card of one account */
  account?: { code: string; name: string };
  /** a report that prints the page on screen says which rows of how many these are */
  page?: { page: number; limit: number; total: number } | null;
}

export function PeriodPrintHeader({ title, period, includeClosing = false, includeDrafts = false, wide, page, account }: PeriodPrintHeaderProps) {
  const rows: Meta = page && page.total > page.limit
    ? [['ردیف‌ها', `${formatPersianNumber((page.page - 1) * page.limit + 1)} تا ${formatPersianNumber(Math.min(page.page * page.limit, page.total))} از ${formatPersianNumber(page.total)}؛ جمع‌ها از همه ردیف‌هاست`]]
    : [];
  return <ReportPrintHeader title={title} wide={wide} meta={[...(account ? [['حساب', `${codeInText(account.code)} ${account.name}`]] as Meta : []), ['دوره', periodText(period)], ...rows, ...unit(), ...closing(includeClosing), ...draftPreviewMeta(includeDrafts)]} />;
}

interface AsOfPrintHeaderProps {
  title: string;
  asOfDate: string;
  includeClosing: boolean;
  includeDrafts?: boolean;
  /** a report whose every amount carries its own unit names the currency it was read for ('' = all) in place of one unit */
  currency?: string;
}

export function AsOfPrintHeader({ title, asOfDate, includeClosing, includeDrafts = false, currency }: AsOfPrintHeaderProps) {
  const money: Meta = currency === undefined ? unit() : [['ارز', currency ? formatCurrencyLabel(currency) : 'همه ارزها']];
  return <ReportPrintHeader title={title} meta={[['تا تاریخ', asOfDate ? formatPersianDate(asOfDate) : 'امروز'], ...money, ...closing(includeClosing), ...draftPreviewMeta(includeDrafts)]} />;
}
