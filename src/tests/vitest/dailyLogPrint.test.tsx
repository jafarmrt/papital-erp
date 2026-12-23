import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { READ_LOADING, READ_OK } from './helpers/readStates';
import { DailyLogPrintHeader } from '../../components/daily-logs/DailyLogPrintHeader';

vi.mock('../../hooks/useCompanyName', () => ({ useCompanyName: () => 'کارگاه آزمون' }));
afterEach(cleanup);

type DailyLogs = ComponentProps<typeof DailyLogPrintHeader>['dl'];
const logs = {
  activeTab: 'all', page: 2, limit: 30, total: 75, selectedDateFilter: null, selectedWorkMode: '', searchQuery: '', systemUsers: [{ id: 4, username: 'sara', full_name: 'سارا' }],
  summaryMode: 'monthly', summaryYear: '1405', summaryMonth: '09', summaryDateFilter: '1405/09/12', summarySelectedUserId: '0', summaryReportData: { total_logs_count: 3 }, logsRead: READ_OK, summaryRead: READ_OK,
};
const heading = (change: Record<string, unknown>) => {
  cleanup();
  render(<DailyLogPrintHeader dl={{ ...logs, ...change } as unknown as DailyLogs} />);
  return screen.getByTestId('report-print-header').textContent;
};

/** Full review, package 9: the filters are not printed, so the heading says what the paper holds */
describe('the printed heading of the daily work logs', () => {
  it('names the day, the filters and the rows on the paper', () => {
    expect(heading({})).toContain('تاریخ:همه تاریخ‌ها');
    expect(heading({})).toContain('گزارش‌ها:۳۱ تا ۶۰ از ۷۵ مورد');
    const narrowed = heading({ activeTab: 'mine', selectedDateFilter: '1405/09/12', selectedWorkMode: 'remote', searchQuery: 'قالب', page: 1, total: 4 });
    for (const text of ['بخش:گزارش‌های من', 'تاریخ:۱۴۰۵/۰۹/۱۲', 'حالت کاری:دورکاری', 'جست‌وجو:«قالب»', 'گزارش‌ها:۴ مورد']) expect(narrowed).toContain(text);
    expect(heading({ total: 0, page: 1, logsRead: READ_LOADING })).toContain('گزارش‌ها:— مورد');
  });

  it('of the summary names its month or day, its person and its own count', () => {
    const monthly = heading({ activeTab: 'summary' });
    for (const text of ['ماه:۱۴۰۵/۰۹', 'همکار:همه همکاران', 'گزارش‌ها:۳ مورد']) expect(monthly).toContain(text);
    const daily = heading({ activeTab: 'summary', summaryMode: 'daily', summarySelectedUserId: '4' });
    for (const text of ['روز:۱۴۰۵/۰۹/۱۲', 'همکار:سارا']) expect(daily).toContain(text);
  });
});
