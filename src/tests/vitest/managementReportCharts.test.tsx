import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { toStorageDate } from '../../utils/calendarDate';
import {
  OTHER_CATEGORIES_LABEL, agingChartBars, categoryShareBars, sparklinePoints, trendPeriodFor,
  type DashboardSummary,
} from '../../lib/reports/reportCharts';
import { purchaseReportFileName, purchaseReportSheet, type PurchaseAmounts, type PurchaseReport } from '../../lib/reports/purchaseReport';
import { canOpenPage } from '../../lib/permissions/pageAccess';

/** v10.1.15 (D-03 بخش ۴، ت۱۴ تا ت۱۶): نمودارهای گزارش‌های مدیریتی، زبانه خرید و ابزارک فروش پیشخوان */

interface FakeAxis { reverse?: boolean; position?: string }
interface FakeOptions { indexAxis?: string; plugins: { legend: { display: boolean } }; scales: { x: FakeAxis; y: FakeAxis } }
interface FakeChart { config: { type: string; data: { labels: string[]; datasets: Array<Record<string, unknown>> }; options: FakeOptions }; destroyed: boolean }
const charts = vi.hoisted(() => [] as FakeChart[]);
// jsdom بوم ندارد؛ Chart.js با کلاسی جایگزین می‌شود که فقط پیکربندی را نگه می‌دارد
vi.mock('chart.js', () => {
  class Chart {
    static register = () => undefined;
    config: FakeChart['config'];
    destroyed = false;
    constructor(_canvas: unknown, config: FakeChart['config']) { this.config = config; charts.push(this); }
    destroy() { this.destroyed = true; }
  }
  return { Chart, BarController: {}, BarElement: {}, CategoryScale: {}, LinearScale: {}, Tooltip: {} };
});
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});
vi.mock('../../hooks/useCompanyName', () => ({ useCompanyName: () => 'کارگاه آزمون' }));
let viewerPermissions: string[] = [];
vi.mock('../../contexts/AuthContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../contexts/AuthContext')>()),
  useViewerAccess: () => ({ permissions: viewerPermissions, isAdmin: false }),
}));
const downloadReportWorkbook = vi.fn();
vi.mock('../../lib/reports/reportWorkbook', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/reports/reportWorkbook')>()),
  downloadReportWorkbook: (...args: unknown[]) => downloadReportWorkbook(...args),
}));
vi.mock('react-hot-toast', () => { const toast = { error: vi.fn(), success: vi.fn() }; return { default: toast, toast }; });

import ManagementReportsPage from '../../pages/ManagementReportsPage';
import { ReportChartCard } from '../../components/reports/charts/ReportChartCard';
import { KeyNumbersCard } from '../../components/dashboard/KeyNumbersCard';

afterEach(() => { cleanup(); fetchJson.mockReset(); downloadReportWorkbook.mockReset(); charts.length = 0; });

const iso = (jalali: string) => toStorageDate(jalali) as string;

function withClient(children: ReactNode, path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={children} />
          <Route path="/management-reports/:tab" element={<ManagementReportsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('report chart data (D-03)', () => {
  it('draws a trend by month, by season over 24 months and by year beyond', () => {
    expect(trendPeriodFor({ from: iso('1405/08/01'), to: iso('1405/08/14') })).toBe('month');
    expect(trendPeriodFor({ from: iso('1403/01/01'), to: iso('1404/12/29') })).toBe('month');
    expect(trendPeriodFor({ from: iso('1402/01/01'), to: iso('1404/12/29') })).toBe('quarter');
    expect(trendPeriodFor({ from: iso('1395/01/01'), to: iso('1404/12/29') })).toBe('year');
  });

  it('keeps the eight largest categories and folds the rest into one bar with its count', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ key: `c${i}`, label: `دسته ${i}`, value: String(100 - i * 10) }));
    const bars = categoryShareBars(rows, '550');
    expect(bars).toHaveLength(9);
    expect(bars[0]).toMatchObject({ key: 'c0', value: '100', percent: 18.2 });
    expect(bars[8]).toMatchObject({ key: '__other', label: `${OTHER_CATEGORIES_LABEL} (۲)`, value: '30', percent: 5.5 });
    expect(categoryShareBars(rows.slice(0, 2), '0').map(b => b.percent)).toEqual([null, null]);
  });

  it('gives the five aging bars their share', () => {
    const buckets = { upTo30: '500', upTo60: '200', upTo90: '100', upTo180: '150', over180: '50' };
    expect(agingChartBars(buckets).map(b => `${b.key}:${b.percent}`)).toEqual(['upTo30:50', 'upTo60:20', 'upTo90:10', 'upTo180:15', 'over180:5']);
  });

  it('draws the dashboard trend right to left, the first month on the right', () => {
    const points = sparklinePoints([0, 50, 100], 104, 44, 2);
    expect(points.map(p => p.x)).toEqual([102, 52, 2]);
    expect(points.map(p => p.y)).toEqual([42, 22, 2]);
    expect(sparklinePoints([5, 5], 104, 44).map(p => p.y)).toEqual([2, 2]);
    expect(sparklinePoints([0, 0], 104, 44).map(p => p.y)).toEqual([22, 22]);
  });
});

describe('report bar chart (D-03)', () => {
  const bars = [
    { label: 'مهر ۱۴۰۵', value: 1_200_000, text: '۱٬۲۰۰٬۰۰۰ ریال' },
    { label: 'آبان ۱۴۰۵', value: 800_000, text: '۸۰۰٬۰۰۰ ریال' },
  ];

  it('loads the chart only for data and says so when every bar is zero', async () => {
    render(<ReportChartCard title="روند فروش" bars={bars.map(b => ({ ...b, value: 0 }))} orientation="vertical" emptyText="در این بازه فروشی نیست." />);
    expect(screen.getByText('در این بازه فروشی نیست.')).toBeTruthy();
    expect(charts).toHaveLength(0);
  });

  it('draws one series right to left with no legend and the full amount in its label', async () => {
    render(<ReportChartCard title="روند فروش" bars={bars} orientation="vertical" emptyText="خالی" />);
    const canvas = await screen.findByRole('img');
    expect(canvas.getAttribute('aria-label')).toBe('روند فروش: مهر ۱۴۰۵ ۱٬۲۰۰٬۰۰۰ ریال، آبان ۱۴۰۵ ۸۰۰٬۰۰۰ ریال');
    await waitFor(() => expect(charts).toHaveLength(1));
    const { config } = charts[0];
    expect(config.data.labels).toEqual(['مهر ۱۴۰۵', 'آبان ۱۴۰۵']);
    expect(config.data.datasets).toHaveLength(1);
    expect(config.options.plugins.legend.display).toBe(false);
    expect(config.options.scales.x.reverse).toBe(true);
    expect(config.options.scales.y.position).toBe('right');
    expect(config.data.datasets[0].borderSkipped).toBe('start');
  });

  it('puts the labels of a horizontal chart on the right with bars growing left', async () => {
    render(<ReportChartCard title="سهم دسته‌ها" bars={bars} orientation="horizontal" emptyText="خالی" />);
    await waitFor(() => expect(charts).toHaveLength(1));
    const { options } = charts[0].config;
    expect(options.indexAxis).toBe('y');
    expect(options.scales.y.position).toBe('right');
    expect(options.scales.x.reverse).toBe(true);
  });
});

const amounts = (over: Partial<PurchaseAmounts> = {}): PurchaseAmounts => ({
  documentCount: 2, returnCount: 0, returnQuantity: null, returnAmount: '0', quantity: null, gross: '5500000', discount: '20000', correction: '0', voidedCount: 0, laterVoidedCount: 0, voidedQuantity: null, voidedAmount: '0', net: '5480000', averageUnitPrice: null, ...over,
});

function samplePurchaseReport(over: Partial<PurchaseReport> = {}): PurchaseReport {
  return {
    range: { from: iso('1405/08/01'), to: iso('1405/08/30') },
    currency: 'all', groupBy: 'supplier', thenBy: null, period: 'month',
    rows: [{ ...amounts(), group: { key: 'p4', label: 'تأمین‌کننده نمونه', code: null, unit: null }, then: null, previousNet: null, changePercent: null }],
    total: 1, page: 1, limit: 50, totals: amounts(), comparison: null,
    ledger: null, ledgerUnavailable: 'no_access',
    topSuppliers: [{ key: 'p4', label: 'تأمین‌کننده نمونه', code: null, unit: null, quantity: null, net: '5480000' }],
    topItems: [{ key: '9', label: 'مهره کریستالی', code: 'R-9', unit: 'عدد', quantity: '30', net: '5080000' }],
    unconvertedDocuments: 0,
    ...over,
  };
}

describe('purchase report (D-03)', () => {
  it('opens the purchases tab only with reports.purchases', () => {
    expect(canOpenPage('/management-reports/purchases', { permissions: ['reports.purchases'] })).toBe(true);
    expect(canOpenPage('/management-reports/purchases', { permissions: ['reports.sales'] })).toBe(false);
    expect(canOpenPage('/management-reports/purchases', { permissions: ['procurement.view'] })).toBe(false);
  });

  it('writes the quantity and the average price of an item breakdown to the sheet', () => {
    const report = samplePurchaseReport({
      groupBy: 'item',
      rows: [{ ...amounts({ quantity: '30', averageUnitPrice: '169333.3333', net: '5080000' }), group: { key: '9', label: 'مهره کریستالی', code: 'R-9', unit: 'عدد' }, then: null, previousNet: null, changePercent: null }],
    });
    const sheet = purchaseReportSheet(report, [['تأمین‌کننده', 'تأمین‌کننده نمونه']]);
    expect(sheet.columns).toEqual(expect.arrayContaining(['کالا', 'مقدار', 'خرید خالص (ریال)']));
    expect(sheet.rows[0][0]).toBe('مهره کریستالی (R-9)');
    expect(sheet.meta).toEqual(expect.arrayContaining([['تأمین‌کننده', 'تأمین‌کننده نمونه']]));
    expect(purchaseReportFileName(report.range)).toBe('گزارش-خرید-۱۴۰۵-۰۸.xlsx');
  });

  it('shows the purchase tab by supplier and exports it with its top lists', async () => {
    viewerPermissions = ['reports.purchases'];
    fetchJson.mockImplementation((url: string) => {
      if (String(url).startsWith('/reports/purchases')) return Promise.resolve(samplePurchaseReport({
        ledgerUnavailable: null,
        unconvertedDocuments: 1,
        ledger: {
          reportNet: '5480000', approved: '5480090', draft: '0', ledgerTotal: '5480090', difference: '-90', accounts: [], unexplained: '-40', tolerance: 1,
          voided: { rows: [{ id: 9, type: 'receipt', refNumber: 'N-9', party: null, date: '2026-10-25', voidedOn: '2026-12-01', ledger: '50', vouchers: [] }], rowCount: 1, difference: '-50' },
        },
      }));
      if (String(url).startsWith('/categories')) return Promise.resolve([{ name: 'مهره', type: 'raw_material' }]);
      return Promise.resolve({ success: true, data: [] });
    });
    withClient(null, '/management-reports/purchases');
    expect((await screen.findAllByText('تأمین‌کننده نمونه')).length).toBeGreaterThan(0);
    expect(screen.getByRole('tab', { name: 'خرید' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('tab', { name: 'فروش' })).toBeNull();
    expect(screen.getByTestId('ledger-check-voided').textContent).toContain('رسید خرید N-۹');
    expect(screen.getByText(/سند ارزی بی نرخ هم در گزارش نیست/)).toBeTruthy();
    const url = String(fetchJson.mock.calls.find(([u]) => String(u).startsWith('/reports/purchases'))?.[0]);
    expect(url).toContain('groupBy=supplier');
    expect(url).toContain('currency=all');
    expect(fetchJson.mock.calls.some(([u]) => String(u).startsWith('/reports/sales'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /خروجی اکسل/ }));
    await waitFor(() => expect(downloadReportWorkbook).toHaveBeenCalledTimes(1));
    const [sheets, fileName] = downloadReportWorkbook.mock.calls[0] as [Array<{ name: string }>, string];
    expect(sheets.map(s => s.name)).toEqual(['گزارش خرید', 'ده تأمین‌کننده بزرگ', 'ده کالای پرخرید', 'سندهای باطل‌شده']);
    expect(fileName).toBe('گزارش-خرید-۱۴۰۵-۰۸.xlsx');

    // full review, package 9: no paper while the rows on screen are of the earlier filter
    const print = () => screen.getByRole('button', { name: 'چاپ' }) as HTMLButtonElement;
    await waitFor(() => expect(print().disabled).toBe(false));
    fetchJson.mockImplementation(() => new Promise(() => undefined));
    fireEvent.change(screen.getByLabelText('تفکیک'), { target: { value: 'item' } });
    await waitFor(() => expect(print().disabled).toBe(true));
  });
});

const summary = (over: Partial<DashboardSummary> = {}): DashboardSummary => ({
  sales: {
    range: { from: iso('1405/08/01'), to: iso('1405/08/14') },
    previousRange: { from: iso('1405/07/01'), to: iso('1405/07/14') },
    netAfterReturns: '12000000', previousNetAfterReturns: '10000000', changePercent: 20,
    trend: ['۰۳', '۰۴', '۰۵', '۰۶', '۰۷', '۰۸'].map((m, i) => ({ key: `1405/${i + 3}`, label: `ماه ${m}`, value: String((i + 1) * 1_000_000) })),
    unconvertedDocuments: 1,
  },
  money: null,
  receivables: {
    kind: 'receivable', total: '40000000', openDocuments: '40000000', over90: '7000000', pastDue: '0', pendingCheques: '0', bouncedCheques: '0',
    advance: '0', chequesInDocuments: '0', draftAdded: '0', draftDeducted: '0',
  },
  unread: [],
  ...over,
});

describe('dashboard key numbers (D-03, v12)', () => {
  it('shows the month sales against last month with its six-month trend and the receivables', async () => {
    fetchJson.mockResolvedValue(summary());
    withClient(<KeyNumbersCard viewer={{ permissions: ['reports.sales', 'accounting.reports'] }} />);
    expect(await screen.findByText('فروش این ماه تا امروز')).toBeTruthy();
    expect(screen.getByText('۱۲٬۰۰۰٬۰۰۰ ریال')).toBeTruthy();
    expect(screen.getByText('+۲۰٪ نسبت به همان روزهای ماه قبل')).toBeTruthy();
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('ماه ۰۳');
    expect(screen.getByText('مطالبات از مشتریان')).toBeTruthy();
    expect(screen.getByText('فاکتورهای بالای ۹۰ روز: ۷٬۰۰۰٬۰۰۰ ریال')).toBeTruthy();
    expect(screen.getByText(/۱ سند ارزی این ماه نرخ تبدیل ندارد/)).toBeTruthy();
    expect(fetchJson.mock.calls.map(([u]) => String(u))).toEqual(['/reports/dashboard-summary']);
  });

  it('shows only the part the server sends', async () => {
    fetchJson.mockResolvedValue(summary({ sales: null }));
    withClient(<KeyNumbersCard viewer={{ permissions: ['reports.sales', 'accounting.reports'] }} />);
    expect(await screen.findByText('مطالبات از مشتریان')).toBeTruthy();
    expect(screen.queryByText('فروش این ماه تا امروز')).toBeNull();
  });

  it('shows the collections and the cash, foreign money apart, and links only to a page the user may open', async () => {
    const money: DashboardSummary['money'] = {
      range: { from: iso('1405/08/01'), to: iso('1405/08/14') },
      cash: [{ currency: 'IRR', amount: '90000000' }, { currency: 'EUR', amount: '120.755' }, { currency: 'USD', amount: '0' }],
      collected: [{ currency: 'IRR', amount: '30000000', allReceipts: '50000000' }, { currency: 'EUR', amount: '20', allReceipts: '20' }],
    };
    fetchJson.mockResolvedValue(summary({ sales: null, receivables: null, money }));
    withClient(<KeyNumbersCard viewer={{ permissions: ['accounting.view'] }} />);
    const cash = await screen.findByRole('link');
    const collected = screen.getByText('وصول از مشتریان، این ماه تا امروز').parentElement!;
    expect(collected.textContent).toContain('وصول از مشتریان، این ماه تا امروز۳۰٬۰۰۰٬۰۰۰ ریال۲۰ یورو');
    expect(collected.textContent).toContain('همه ورودی حساب‌ها: ۵۰٬۰۰۰٬۰۰۰ ریال');
    expect(cash.textContent).toContain('موجودی نقد و بانک‌ها۹۰٬۰۰۰٬۰۰۰ ریال۱۲۰٫۷۵۵ یورو');
    expect(cash.textContent).not.toContain('دلار');
    // the collections stand only in the treasury page, which this user may not open
    expect(cash.getAttribute('href')).toBe('/accounting/dashboard');
    cleanup();
    withClient(<KeyNumbersCard viewer={{ permissions: ['accounting.treasury'] }} />);
    expect((await screen.findAllByRole('link')).map(a => a.getAttribute('href'))).toEqual(['/accounting/treasury', '/accounting/treasury']);
  });

  it('puts the overdue part of the receivables first', async () => {
    const receivables = { ...summary().receivables!, pastDue: '5000000' };
    fetchJson.mockResolvedValue(summary({ sales: null, receivables }));
    withClient(<KeyNumbersCard viewer={{ permissions: ['accounting.reports'] }} />);
    const tile = await screen.findByRole('link');
    expect(tile.textContent).toContain('مطالبات از مشتریان۴۰٬۰۰۰٬۰۰۰ ریالسررسید گذشته: ۵٬۰۰۰٬۰۰۰ ریال');
    expect(tile.getAttribute('href')).toBe('/management-reports/aging?kind=receivable');
  });

  it('names a part that could not be read beside the others, and reads again', async () => {
    fetchJson.mockResolvedValue(summary({ sales: null, unread: ['sales', 'money'] }));
    withClient(<KeyNumbersCard viewer={{ permissions: ['reports.sales', 'accounting.view', 'accounting.reports'] }} />);
    expect((await screen.findByRole('alert')).textContent).toContain('فروش ماه، وصول و موجودی نقد از سرور خوانده نشد.');
    expect(screen.getByText('مطالبات از مشتریان')).toBeTruthy();
    fetchJson.mockResolvedValue(summary());
    fireEvent.click(screen.getByText('تلاش دوباره'));
    expect(await screen.findByText('فروش این ماه تا امروز')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so when the summary cannot be read', async () => {
    fetchJson.mockRejectedValue(new Error('down'));
    withClient(<KeyNumbersCard viewer={{ permissions: ['reports.sales', 'accounting.reports'] }} />);
    expect((await screen.findByRole('alert')).textContent).toContain('عددهای مهم از سرور خوانده نشد');
    expect(screen.queryByRole('link')).toBeNull();
  });
});
