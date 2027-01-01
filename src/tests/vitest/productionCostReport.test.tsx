import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ProductionCostFigures, ProductionCostReport } from '../../lib/reports/productionCostReport';
import { productionCostFileName, productionCostSheets } from '../../lib/reports/productionCostReport';
import { presetRange } from '../../lib/reports/reportPeriods';
import { getTodayIsoDate } from '../../utils';
import { toStorageDate } from '../../utils/calendarDate';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});
vi.mock('../../hooks/useCompanyName', () => ({ useCompanyName: () => 'کارگاه آزمون' }));
vi.mock('../../contexts/AuthContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../contexts/AuthContext')>()),
  useViewerAccess: () => ({ permissions: ['accounting.reports'], isAdmin: false }),
}));
const downloadReportWorkbook = vi.fn();
vi.mock('../../lib/reports/reportWorkbook', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/reports/reportWorkbook')>()),
  downloadReportWorkbook: (...args: unknown[]) => downloadReportWorkbook(...args),
}));

import ManagementReportsPage from '../../pages/ManagementReportsPage';

afterEach(() => { cleanup(); fetchJson.mockReset(); downloadReportWorkbook.mockReset(); });

const range = { from: String(toStorageDate('1405/04/01')), to: String(toStorageDate('1405/05/31')) };
const figures = (over: Partial<ProductionCostFigures> = {}): ProductionCostFigures => ({
  materials: '600000', wages: '200000', salaries: '100000', waste: '50000', other: '150000', spent: '1100000', products: '800000', wipChange: '100000',
  gap: '200000', gapPercent: 25, unissuedWork: '0', ...over,
});
const nothing = figures({ materials: '0', wages: '0', salaries: '0', waste: '0', other: '0', spent: '0', products: '0', wipChange: '0', gap: '0', gapPercent: null });
const sample = (over: Partial<ProductionCostReport> = {}): ProductionCostReport => ({
  range,
  months: [{ key: '1405/04', label: 'تیر ۱۴۰۵', ...figures() }, { key: '1405/05', label: 'مرداد ۱۴۰۵', ...nothing }],
  totals: figures(),
  otherAccounts: [{ code: '6003', name: 'سربار ساخت', amount: '150000' }],
  outsideAccounts: [{ code: '7002', name: 'اجاره', amount: '90000' }],
  drafts: { count: 0, amount: '0', currency: 'IRR', onlyCurrency: '', startDate: range.from, endDate: range.to, rowsOf: 'cost' },
  ...over,
});
const waiting = { ...sample().drafts, count: 3, amount: '700000' };

function open(report: ProductionCostReport) {
  fetchJson.mockResolvedValue(report);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/management-reports/production-cost']}>
        <Routes><Route path="/management-reports/:tab" element={<ManagementReportsPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map(cell => cell.textContent);
const verdict = async () => (await screen.findByTestId('production-cost-verdict')).textContent;

describe('the production cost tab', () => {
  it('reads this year and shows each month beside the total of them', async () => {
    open(sample());
    const table = await screen.findByRole('table', { name: 'هزینهٔ تولید ماه به ماه' });
    const today = getTodayIsoDate();
    expect(fetchJson.mock.calls[0][0]).toBe(`/reports/production-cost?from=${presetRange('this_year', today)?.from}&to=${today}`);
    const [, first, second, total] = within(table).getAllByRole('row');
    const amounts = ['۶۰۰٬۰۰۰', '۲۰۰٬۰۰۰', '۱۰۰٬۰۰۰', '۵۰٬۰۰۰', '۱۵۰٬۰۰۰', '۱٬۱۰۰٬۰۰۰', '۸۰۰٬۰۰۰', '۱۰۰٬۰۰۰', '۲۰۰٬۰۰۰', '۲۵٪'];
    expect(cells(first)).toEqual(['تیر ۱۴۰۵', ...amounts]);
    expect(cells(second)).toEqual(['مرداد ۱۴۰۵', ...amounts.map(() => '—')]);
    expect(cells(total)).toEqual(['جمع', ...amounts]);
    expect(within(screen.getByRole('table', { name: 'هزینه‌هایی که در این گزارش نیست' })).getByRole('row').textContent).toContain('اجاره');
  });

  it('says in words what a gap on either side means, and which work has no payslip', async () => {
    open(sample());
    expect(await verdict()).toContain('۲۰۰٬۰۰۰ ریال هزینه شده ولی در بهای هیچ محصولی نیامده است');
    expect(screen.queryByText(/هنوز فیش حقوق ندارد/)).toBeNull();
    cleanup();
    open(sample({ totals: figures({ products: '1300000', gap: '-300000', gapPercent: -23.1, unissuedWork: '40000' }) }));
    expect(await verdict()).toContain('محصول‌ها ۳۰۰٬۰۰۰ ریال گران‌تر از هزینهٔ واقعی');
    expect(screen.getByText(/هنوز فیش حقوق ندارد/).textContent).toContain('۴۰٬۰۰۰ ریال کارمزد');
    cleanup();
    open(sample({ totals: figures({ gap: '0', gapPercent: 0 }) }));
    expect(await verdict()).toContain('همهٔ هزینهٔ کارگاه');
  });

  it('names the drafts it leaves out, and asks for them when the box is ticked', async () => {
    open(sample({ drafts: waiting }));
    expect((await screen.findByTestId('uncounted-drafts')).textContent).toContain('۳ سند پیش‌نویس با ردیف هزینه یا تولید');
    fetchJson.mockResolvedValue(sample({ drafts: { ...waiting, counted: true } }));
    fireEvent.click(screen.getByLabelText('با پیش‌نویس‌ها'));
    await waitFor(() => expect(screen.getByTestId('uncounted-drafts').textContent).toContain('پیش‌نمایش'));
    expect(String(fetchJson.mock.calls.at(-1)?.[0])).toContain('&includeDrafts=true');
    expect(screen.getByTestId('report-print-header').textContent).toContain('پیش‌نمایش، با سندهای پیش‌نویس');
  });

  it('says so when nothing was spent or made, instead of a table of dashes', async () => {
    open(sample({ months: [], totals: nothing, otherAccounts: [], drafts: waiting }));
    expect(await screen.findByText(/نه هزینهٔ تولیدی ثبت شده و نه محصولی/)).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'هزینهٔ تولید ماه به ماه' })).toBeNull();
    expect(screen.getByTestId('uncounted-drafts')).toBeTruthy();
  });
});

describe('the Excel file of the production cost', () => {
  it('has the months as rial numbers and the accounts behind and outside them', async () => {
    open(sample({ drafts: waiting }));
    await screen.findByTestId('production-cost-verdict');
    fireEvent.click(screen.getByRole('button', { name: /خروجی اکسل/ }));
    await waitFor(() => expect(downloadReportWorkbook).toHaveBeenCalled());
    const [sheets, name] = downloadReportWorkbook.mock.calls[0];
    expect(sheets).toEqual(productionCostSheets(sample({ drafts: waiting })));
    expect(name).toBe(productionCostFileName({ range }));
    const [months, accounts] = productionCostSheets(sample({ drafts: waiting }));
    const row = [600000, 200000, 100000, 50000, 150000, 1100000, 800000, 100000, 200000, 25, 0];
    expect(months.rows).toEqual([['تیر ۱۴۰۵', ...row], ['مرداد ۱۴۰۵', 0, 0, 0, 0, 0, 0, 0, 0, 0, null, 0]]);
    expect(months.totals).toEqual(['جمع', ...row]);
    expect(months.columns).toHaveLength(row.length + 1);
    expect(months.meta).toContainEqual(['سند پیش‌نویسِ شمرده‌نشده', '۳']);
    expect(accounts.rows).toEqual([['هزینه‌های دیگر کارگاه', '6003', 'سربار ساخت', 150000], ['بیرون از این حساب', '7002', 'اجاره', 90000]]);
    expect(productionCostSheets(sample({ otherAccounts: [], outsideAccounts: [] }))).toHaveLength(1);
  });
});
