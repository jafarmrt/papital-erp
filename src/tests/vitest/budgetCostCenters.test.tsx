import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import {
  averageAmount, budgetFigures, budgetResult, budgetTotal, budgetYears, isSilentBudgetRow, monthsNotBegun, readableAmount, type BudgetPast, type BudgetReport, type BudgetRow,
} from '../../lib/accounting/budget';
import { budgetDraftOf, changedBudgetCells, fillBudgetFromPast, writableBudgetRows } from '../../lib/accounting/budgetForm';
import { budgetSheets } from '../../lib/accounting/budgetSheets';
import { costCenterMonthTotals, costCenterSheets } from '../../lib/accounting/costCenterSheets';
import { offeredCostCenters, sentCostCenter, takesCostCenter, type CostCenter, type CostCenterReport } from '../../lib/accounting/costCenters';

/** v12 (piece 3و): the sums and words of the budget, what its form sends, and the two tabs with the cost centre field */

const fetchJson = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({ fetchJson }));
let permissions: string[] = [];
vi.mock('../../contexts/AuthContext', () => ({
  useHasPermission: (code: string) => permissions.includes(code),
  useHasAnyPermission: (codes: readonly string[]) => codes.some(code => permissions.includes(code)),
}));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useRialDisplay: () => rialDisplayOf('IRR') };
});
vi.mock('../../components/reports/ReportPrintHeader', () => ({ ReportPrintHeader: () => null }));
vi.mock('../../components/common/RialEquivalent', () => ({ RialEquivalent: () => null, RIAL_INPUT_UNIT: 'ریال' }));
// the shared picture of today: 1 Khordad 1406
vi.mock('../../utils', async () => ({ ...await vi.importActual<object>('../../utils'), getTodayJalaliDate: () => '1406/03/01' }));

const { BudgetTab } = await import('../../components/reports/budget/BudgetTab');
const { CostCentersTab } = await import('../../components/reports/costCenters/CostCentersTab');
const { TreasuryTransactionModal } = await import('../../components/accounting/treasury/TreasuryTransactionModal');
const { PettyCashLineFields } = await import('../../components/accounting/treasury/PettyCashLineFields');
const { emptyPettyCashLine } = await import('../../lib/treasury/pettyCash');

const year = (...first: Array<string | null>) => Array.from({ length: 12 }, (_, i) => first[i] ?? null);
const spent = (...first: string[]) => year(...first).map(amount => amount ?? '0');
const row = (part: Partial<BudgetRow>): BudgetRow => ({ kind: 'expense', accountId: 1, code: '7001', name: 'اجاره', active: true, budget: year(), actual: spent(), ...part });
const rent = row({ budget: year('60', '60'), actual: spent('65', '60') });
const freight = row({ accountId: 2, code: '7003', name: 'حمل', budget: year('100'), actual: spent('88', '7') });
const silent = row({ accountId: 3, code: '7004', name: 'بیمه' });
const old = row({ accountId: 4, code: '7005', name: 'قدیمی', active: false });
const sales = row({ kind: 'sales', accountId: null, code: '', name: 'فروش', budget: year('900'), actual: spent('870') });
const goods = row({ kind: 'purchase', accountId: null, code: '', name: 'خرید کالا و مواد', budget: year('300'), actual: spent('450') });
const report: BudgetReport = {
  year: 1406, version: 4, updatedAt: null, updatedByName: '', currentMonth: 3, includeDrafts: true, drafts: { count: 0, first: null, last: null } as unknown as BudgetReport['drafts'],
  unconvertedPurchases: 0, rows: [sales, rent, freight, silent, old, goods],
};
const centers: CostCenter[] = [
  { id: 1, name: 'کارگاه', isActive: true, version: 1 }, { id: 2, name: 'دفتر', isActive: true, version: 1 }, { id: 3, name: 'غرفهٔ قدیم', isActive: false, version: 2 },
];

describe('the sums and words of the budget', () => {
  it('says what the sketch says for each row', () => {
    const said = (r: BudgetRow) => { const { difference, text, tone } = budgetResult(r.kind, budgetFigures(r, [1])); return [difference, text, tone]; };
    expect(said(sales)).toEqual(['30', 'کمتر از هدف', 'under']);
    expect(said(rent)).toEqual(['5', 'بیشتر', 'over']);
    expect(said(freight)).toEqual(['12', 'مانده', 'good']);
    expect(said({ ...rent, actual: spent('60') })).toEqual(['0', 'برابر', 'even']);
    expect(said({ ...rent, budget: year() })).toEqual(['0', 'بی بودجه', 'none']);
    expect(budgetResult('sales', { budget: '900', actual: '0' }, true).text).toBe('');
  });

  it('adds the expenses alone, and keeps what has no budget apart', () => {
    expect(budgetTotal(report.rows, [1])).toEqual({ budget: '160', actual: '153', missing: 0, unbudgeted: '0' });
    expect(budgetTotal(report.rows, [1, 2])).toMatchObject({ budget: '220', actual: '220', unbudgeted: '7' });
    expect(budgetFigures(freight, [1, 2])).toEqual({ budget: '100', actual: '95', missing: 1 });
    expect([rent, silent].map(isSilentBudgetRow)).toEqual([false, true]);
    expect([monthsNotBegun(report, [3, 4]), monthsNotBegun(report, [4])]).toEqual([false, true]);
    expect(budgetYears(1405)).toContain(1406);
  });

  it('makes a first number of the chosen past months', () => {
    expect(['1234567', '999999', '12', '0'].map(readableAmount)).toEqual(['1230000', '1000000', '12', '0']);
    expect(averageAmount(['100', '200', '900'], [0, 1])).toBe('150');
    expect([averageAmount(['-5'], [0]), averageAmount(['5'], [])]).toEqual([null, null]);
  });
});

describe('the form of the budget', () => {
  const rows = writableBudgetRows(report);
  it('leaves out an account out of use that never had a budget', () => {
    expect(rows.map(r => r.name)).toEqual(['فروش', 'اجاره', 'حمل', 'بیمه', 'خرید کالا و مواد']);
  });
  it('sends the changed months alone, and fills the empty ones without touching a written amount', () => {
    const past: BudgetPast = { months: ['1405/01', '1405/02'], rows: [{ kind: 'expense', accountId: 2, actual: ['10', '30'] }] };
    const { draft, filled } = fillBudgetFromPast(rows, budgetDraftOf(rows), past, [0, 1]);
    expect(filled).toBe(11);
    expect(changedBudgetCells(rows, draft)).toHaveLength(11);
    expect(changedBudgetCells(rows, draft)[0]).toEqual({ kind: 'expense', accountId: 2, month: 2, amount: '20' });
    const cleared = { ...budgetDraftOf(rows), 'expense:1': ['60.0', '', ...Array<string>(10).fill('')] };
    expect(changedBudgetCells(rows, cleared)).toEqual([{ kind: 'expense', accountId: 1, month: 2, amount: null }]);
  });
  it('writes the Excel file with the goods bought below the sum', () => {
    const [both, budget] = budgetSheets(report);
    expect(both.rows.slice(0, 5).map(r => r.slice(1))).toEqual([['فروش', 900, 870, -30], ['اجاره', 60, 65, 5], ['حمل', 100, 88, -12], ['جمع هزینه‌ها', 160, 153, -7], ['خرید کالا و مواد', 300, 450, 150]]);
    expect(budget.rows[2].slice(0, 3)).toEqual(['حمل', 100, null]);
  });
});

const costs: CostCenterReport = {
  year: 1406, includeDrafts: true, drafts: report.drafts,
  centers: [
    { id: 1, name: 'کارگاه', isActive: true, months: spent('40', '5'), kinds: [{ accountId: 1, code: '7001', name: 'اجاره', months: spent('40', '5') }] },
    { id: null, name: 'عمومی', isActive: true, months: spent('113'), kinds: [{ accountId: 2, code: '7003', name: 'حمل', months: spent('113') }] },
  ],
};

describe('the cost centres', () => {
  it('belong to an expense, and a centre put aside is offered only where it stands', () => {
    expect(['expense', 'cost_of_sales', 'asset', 'revenue', undefined].map(takesCostCenter)).toEqual([true, true, false, false, false]);
    expect(offeredCostCenters(centers).map(c => c.id)).toEqual([1, 2]);
    expect(offeredCostCenters(centers, 3).map(c => c.id)).toEqual([1, 2, 3]);
    const accounts = [{ id: 7, accountType: 'expense' }, { id: 8, accountType: 'asset' }];
    expect([7, 8, ''].map(accountId => sentCostCenter(accounts, { accountId: accountId as number | '', costCenterId: 2 }))).toEqual([2, null, null]);
  });
  it('add up by month, also in the Excel file', () => {
    expect(costCenterMonthTotals(costs).slice(0, 3)).toEqual(['153', '5', '0']);
    const [all, kinds] = costCenterSheets(costs);
    expect(all.rows.map(r => [r[0], r[1], r.at(-1)])).toEqual([['کارگاه', 40, 45], ['عمومی', 113, 113], ['جمع هزینه‌ها', 153, 158]]);
    expect(kinds.rows.map(r => r.slice(0, 3))).toEqual([['کارگاه', 'اجاره', 40], ['عمومی', 'حمل', 113]]);
  });
});

const show = (node: ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>,
);
const sent = (method: string) => fetchJson.mock.calls.filter(([, options]) => (options as RequestInit | undefined)?.method === method)
  .map(([url, options]) => [url, JSON.parse(String((options as RequestInit).body))]);

beforeEach(() => {
  permissions = ['reports.budget'];
  fetchJson.mockReset();
  fetchJson.mockImplementation((url: string, options?: RequestInit) => {
    if (options?.method) return Promise.resolve({ version: 5, changed: 1 });
    if (url.startsWith('/accounting/budget/past')) return Promise.resolve({ months: ['1405/12'], rows: [{ kind: 'expense', accountId: 3, actual: ['12345'] }] });
    if (url.startsWith('/accounting/budget/')) return Promise.resolve(report);
    if (url.startsWith('/accounting/cost-centers/report/')) return Promise.resolve(costs);
    if (url.startsWith('/accounting/cost-centers/imported')) return Promise.resolve({ names: [{ text: 'کارگاه قدیم', rows: 2, amount: '25' }, { text: 'غرفه', rows: 1, amount: '7' }] });
    if (url.startsWith('/accounting/cost-centers/rows')) {
      const line = { voucherId: 1, voucherNumber: 12, voucherStatus: 'draft', date: '2027-03-25', accountCode: '7003', accountName: 'حمل', description: 'پیک', costCenterId: null };
      return Promise.resolve({ total: 2, amount: '113', rows: [{ ...line, id: 71, amount: '120', follows: false }, { ...line, id: 72, amount: '-7', follows: true }] });
    }
    if (url.includes('contra-accounts')) return Promise.resolve({ success: true, data: [{ id: 7, code: '7003', name: 'حمل', accountType: 'expense' }, { id: 9, code: '3202', name: 'پیش‌دریافت', accountType: 'liability' }] });
    if (url === '/accounting/cost-centers') return Promise.resolve({ centers });
    return Promise.reject(new Error(`no answer for ${url}`));
  });
});
afterEach(cleanup);

describe('the budget tab', () => {
  it('opens on this month of 1406 and offers no writing to a reader', async () => {
    show(<BudgetTab />);
    const table = await screen.findByRole('table');
    expect((screen.getByLabelText('ماه') as HTMLSelectElement).value).toBe('3');
    fireEvent.change(screen.getByLabelText('ماه'), { target: { value: '1' } });
    expect(table.textContent).toContain('کمتر از هدف');
    expect(table.textContent).toContain('جمع هزینه‌ها');
    expect(table.textContent).not.toContain('بیمه');
    expect(screen.queryByRole('button', { name: /نوشتن بودجه/ })).toBeNull();
  });
  it('fills the empty months from the past and saves over the version it opened with', async () => {
    permissions.push('reports.budget_write');
    show(<BudgetTab />);
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: /نوشتن بودجه/ }));
    fireEvent.click(screen.getByRole('button', { name: /پر کردن از میانگین/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'پر کردن خانه‌های خالی' }).then(async button => { await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false)); return button; }));
    fireEvent.click(await screen.findByRole('button', { name: /ذخیره/ }));
    await waitFor(() => expect(sent('PUT')).toHaveLength(1));
    const [url, body] = sent('PUT')[0] as [string, { version: number; cells: unknown[] }];
    expect([url, body.version, body.cells.length, body.cells[0]]).toEqual(['/accounting/budget/1406', 4, 12, { kind: 'expense', accountId: 3, month: 1, amount: '12300' }]);
  });
});

describe('the cost centre tab', () => {
  it('shows the figures alone to a reader of the report', async () => {
    show(<CostCentersTab />);
    const table = await screen.findByRole('table');
    expect(within(table).queryByRole('button', { name: /ردیف‌های سند/ })).toBeNull();
    for (const name of [/اکسل قدیمی/, /نام مرکزها/]) expect(screen.queryByRole('button', { name })).toBeNull();
    fireEvent.click(within(table).getByRole('button', { name: 'عمومی' }));
    expect(table.textContent).toContain('حمل');
  });
  it('moves the ticked rows of a figure, and leaves a reversal row out', async () => {
    permissions.push('accounting.reports', 'accounting.vouchers');
    show(<CostCentersTab />);
    fireEvent.click(await screen.findByRole('button', { name: /ردیف‌های سند عمومی، فروردین/ }));
    fireEvent.click(await screen.findByLabelText('همهٔ ردیف‌های این صفحه'));
    fireEvent.change(await screen.findByLabelText('مرکز تازهٔ ردیف‌های تیک‌خورده'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /بردن .* به این مرکز/ }));
    await waitFor(() => expect(sent('POST')).toEqual([['/accounting/cost-centers/rows', { rowIds: [71], from: null, to: 2 }]]));
    expect(fetchJson.mock.calls.some(([url]) => String(url).includes('rows?year=1406') && String(url).includes('month=1') && !String(url).includes('centerId'))).toBe(true);
  });
  it('fills the old names that were given a centre, and only those', async () => {
    permissions.push('accounting.vouchers');
    show(<CostCentersTab />);
    fireEvent.click(await screen.findByRole('button', { name: /اکسل قدیمی/ }));
    const pick = await screen.findByLabelText('مرکز امروز برای کارگاه قدیم');
    await waitFor(() => expect(within(pick).getAllByRole('option')).toHaveLength(3));
    fireEvent.change(pick, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /پر کردن مرکز/ }));
    await waitFor(() => expect(sent('POST')).toEqual([['/accounting/cost-centers/imported', { choices: [{ text: 'کارگاه قدیم', centerId: 1 }] }]]));
  });
  it('renames a centre, puts it aside and adds one', async () => {
    permissions.push('accounting.coa');
    show(<CostCentersTab />);
    fireEvent.click(await screen.findByRole('button', { name: /نام مرکزها/ }));
    fireEvent.change(await screen.findByLabelText('نام مرکز کارگاه'), { target: { value: 'کارگاه نقره' } });
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(sent('PUT')).toEqual([['/accounting/cost-centers/1', { name: 'کارگاه نقره', isActive: true, version: 1 }]]));
    await waitFor(() => expect((screen.getByRole('button', { name: 'به کار گرفتن' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'به کار گرفتن' }));
    await waitFor(() => expect(sent('PUT')[1]).toEqual(['/accounting/cost-centers/3', { name: 'غرفهٔ قدیم', isActive: true, version: 2 }]));
    fireEvent.change(screen.getByLabelText('نام مرکز تازه'), { target: { value: ' انبار ' } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'افزودن' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'افزودن' }));
    await waitFor(() => expect(sent('POST')).toEqual([['/accounting/cost-centers', { name: 'انبار' }]]));
  });
});

describe('the field on an expense line', () => {
  const accounts = [{ id: 7, code: '7003', name: 'حمل', level: 'subsidiary', accountType: 'expense', nature: 'both' }, { id: 8, code: '2001', name: 'تجهیزات', level: 'subsidiary', accountType: 'asset', nature: 'both' }] as never;
  const line = (accountId: number | null, onChange = vi.fn()) => (
    <PettyCashLineFields line={{ ...emptyPettyCashLine(1), accountId }} lineNo={1} accounts={accounts} accountsLoading={false} canRemove={false} onChange={onChange} onRemove={() => undefined} />
  );
  it('is there for an expense, optional, and not for an asset', async () => {
    const onChange = vi.fn();
    show(line(7, onChange));
    const field = await screen.findByLabelText('مرکز هزینه ردیف ۱');
    expect((field as HTMLSelectElement).value).toBe('');
    fireEvent.change(field, { target: { value: '2' } });
    expect(onChange).toHaveBeenCalledWith({ costCenterId: 2 });
    cleanup();
    show(line(8));
    expect(screen.queryByLabelText('مرکز هزینه ردیف ۱')).toBeNull();
  });

  it('is on a miscellaneous payment once its account is an expense, and is sent with it', async () => {
    const onSave = vi.fn(async (_data: Record<string, unknown>) => undefined);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const modal = (isOpen: boolean) => (
      <QueryClientProvider client={client}><MemoryRouter>
        <TreasuryTransactionModal isOpen={isOpen} onClose={() => undefined} type="payment" customers={[]} personnelList={[]} appCurrency="IRR" onSave={onSave}
          bankAccounts={[{ id: 5, code: '1003-01', title: 'بانک آزمون', type: 'bank', currency: 'IRR', currentBalance: 0, accountId: 40 } as never]} />
      </MemoryRouter></QueryClientProvider>
    );
    // the page keeps the window mounted while it is closed
    const { rerender, container } = render(modal(false));
    rerender(modal(true));
    fireEvent.change(container.querySelector('select:has(option[value="personnel"])')!, { target: { value: 'other' } });
    expect(screen.queryByLabelText('مرکز هزینه (اختیاری)')).toBeNull();
    fireEvent.focus(await screen.findByPlaceholderText('جست‌وجو و انتخاب سرفصل معین...'));
    fireEvent.click(await screen.findByText(/حمل/));
    fireEvent.change(await screen.findByLabelText('مرکز هزینه (اختیاری)'), { target: { value: '2' } });
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({ contraAccountId: 7, costCenterId: 2 });
  });
});
