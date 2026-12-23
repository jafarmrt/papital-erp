/**
 * Full review, package 9: a read that failed is never shown as «nothing is recorded» or as zero; it says so and offers
 * «تلاش دوباره».
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps, ReactElement } from 'react';
import { ListState, ListStateRow, READ_AGAIN, ReadGate, ReadNotice } from '../../components/common/ListState';
import { knownCount, readsTogether, readStateOf } from '../../lib/readState';
import { READ_LOADING, READ_OK, readFailed } from './helpers/readStates';

vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: () => true, useHasAnyPermission: () => true }));
vi.mock('../../hooks/usePieceworkPermissions', () => ({
  usePieceworkPermissions: () => ({ canManageTasks: true, canLog: true, canIssuePayroll: true, canPay: true }),
}));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});

import { CategoriesTab } from '../../components/settings/CategoriesTab';
import { TrialBalanceView } from '../../components/accounting/reports/TrialBalanceView';
import { IncomeStatementView } from '../../components/accounting/reports/IncomeStatementView';
import { PieceworkTasksTab } from '../../components/piecework/PieceworkTasksTab';
import { PieceworkStatsCards } from '../../components/piecework/PieceworkStatsCards';
import { OnlineColleaguesCard } from '../../components/dashboard/social/OnlineColleaguesCard';

afterEach(cleanup);

describe('ListState', () => {
  it('shows loading, then a failure with a retry, then the empty text', () => {
    const view = render(<ListState read={READ_LOADING} empty="کالایی نیست" />);
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryByText('کالایی نیست')).toBeNull();

    view.rerender(<ListState read={readFailed()} empty="کالایی نیست" failedTitle="فهرست کالاها خوانده نشد" />);
    expect(screen.getByRole('alert').textContent).toContain('فهرست کالاها خوانده نشد');
    expect(screen.queryByText('کالایی نیست')).toBeNull();

    view.rerender(<ListState read={READ_OK} empty="کالایی نیست" />);
    expect(screen.getByText('کالایی نیست')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a refresh that failed keeps the empty text of the answer on hand, with the failure above it', () => {
    render(<ListState read={{ ...readFailed(), known: true }} empty="جست‌وجو نتیجه‌ای نداشت" failedTitle="فهرست کالاها خوانده نشد" />);
    expect(screen.getByText('جست‌وجو نتیجه‌ای نداشت')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('آخرین به‌روزرسانی از سرور خوانده نشد');
    expect(screen.queryByText('فهرست کالاها خوانده نشد')).toBeNull();
  });

  it('one press of the retry reads once and the button waits for the answer', async () => {
    let answer: () => void = () => undefined;
    const retry = vi.fn(() => new Promise<void>(resolve => { answer = resolve; }));
    render(<table><tbody><ListStateRow colSpan={2} read={readFailed(retry)} empty="ردیفی نیست" /></tbody></table>);
    const button = screen.getByRole('button', { name: READ_AGAIN }) as HTMLButtonElement;
    fireEvent.click(button);
    fireEvent.click(button);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    await act(async () => { answer(); });
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it('numbers behind ReadGate wait for the answer; ReadNotice stands above what stays on screen', () => {
    const view = render(<ReadGate read={readFailed()}><p>۰ ریال</p></ReadGate>);
    expect(screen.queryByText('۰ ریال')).toBeNull();
    view.rerender(<ReadGate read={READ_OK}><p>۰ ریال</p></ReadGate>);
    expect(screen.getByText('۰ ریال')).toBeTruthy();
    // a later refresh that fails keeps the numbers of the answer on hand
    view.rerender(<ReadGate read={{ ...readFailed(), known: true }}><p>۰ ریال</p></ReadGate>);
    expect(screen.getByText('۰ ریال')).toBeTruthy();
    view.rerender(<ReadNotice read={READ_OK} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the state of a read', () => {
  const refetch = vi.fn();
  it('a read that is switched off is neither loading nor failed', () => {
    const off = readStateOf({ data: undefined, error: null, isPending: true, fetchStatus: 'idle', refetch });
    expect([off.loading, off.error, off.known]).toEqual([false, null, false]);
  });

  it('several reads: one failure is the failure of all, and the retry repeats only the failed one', () => {
    const well = { ...READ_OK, retry: vi.fn() };
    const failed = readFailed(vi.fn());
    const both = readsTogether(well, failed);
    expect(both.error).toBe(failed.error);
    expect(both.known).toBe(false);
    void both.retry();
    expect(well.retry).not.toHaveBeenCalled();
    expect(failed.retry).toHaveBeenCalledTimes(1);
  });

  it('a count is «—» until there is an answer', () => {
    expect(knownCount(READ_LOADING, 0)).toBe('—');
    expect(knownCount(READ_OK, 0)).toBe('۰');
  });
});

describe('screens whose read failed', () => {
  const noop = () => undefined;
  const screens: Array<[string, ReactElement, string]> = [
    ['categories', <CategoriesTab categories={[]} read={readFailed()} onOpenCreateModal={noop} onOpenEditModal={noop} onDeleteCategory={noop} />, 'هیچ دسته‌بندی ثبت نشده است.'],
    ['trial balance', <TrialBalanceView {...({ filteredTrialRows: [], loading: false, trialLevel: 'all', trialCols: '4', period: { startDate: '', endDate: '' }, trialTotals: { isBalanced: true, diff: 0 } } as unknown as ComponentProps<typeof TrialBalanceView>)} read={readFailed()} />, 'کاملاً متوازن است'],
    ['income statement', <IncomeStatementView incomeStatement={null} read={readFailed()} startDate="" endDate="" onPeriodChange={noop} onApplyIncomeFilter={noop} />, 'ثبتی یافت نشد'],
    ['piecework titles', <PieceworkTasksTab {...({ tasksList: [], categoriesList: [] } as unknown as ComponentProps<typeof PieceworkTasksTab>)} read={readFailed()} />, 'یافت نشد'],
    ['colleagues of today', <OnlineColleaguesCard colleagues={[]} loading={false} read={readFailed()} />, 'هنوز همکار دیگری امروز نیامده است.'],
  ];

  it.each(screens)('%s: says the read failed, not that there is nothing', (_name, screenUnderTest, emptyText) => {
    const { container } = render(screenUnderTest);
    expect(screen.getByRole('alert').textContent).toContain('از سرور خوانده نشد');
    expect(screen.getByRole('button', { name: READ_AGAIN })).toBeTruthy();
    expect(container.textContent).not.toContain(emptyText);
  });

  it('a card whose number was not read shows «—», not zero', () => {
    const { container } = render(<PieceworkStatsCards totalLoggedAmount={null} pendingLoggedAmount={null} payrollsCount={null} tasksCount={null} />);
    expect(container.textContent).not.toContain('۰');
    expect(container.textContent?.match(/—/g)).toHaveLength(4);
  });
});
