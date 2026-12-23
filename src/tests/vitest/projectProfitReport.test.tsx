import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  defaultProjectProfitParams, projectCostLines, projectProfitExplanations, projectProfitFileName, projectProfitProductSheet, projectProfitSearch, projectProfitSheet, projectProfitWarnings,
  type ProjectProfitReport, type ProjectProfitRow,
} from '../../lib/reports/projectProfitReport';
import { canOpenPage } from '../../lib/permissions/pageAccess';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { QUERY_KEYS } from '../../lib/queryKeys';

/** v12: the tab «سود پروژه‌ها» of «گزارش‌های مدیریتی» and the profit card of a project's page, with their Excel file and print */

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
  useHasPermission: (key: string) => viewerPermissions.includes(key),
}));
const downloadReportWorkbook = vi.fn();
vi.mock('../../lib/reports/reportWorkbook', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/reports/reportWorkbook')>()),
  downloadReportWorkbook: (...args: unknown[]) => downloadReportWorkbook(...args),
}));
vi.mock('react-hot-toast', () => { const toast = { error: vi.fn(), success: vi.fn() }; return { default: toast, toast }; });

import ManagementReportsPage from '../../pages/ManagementReportsPage';
import { ProjectProfitCard } from '../../components/project/workspace/ProjectProfitCard';

const print = vi.fn();
beforeEach(() => { vi.stubGlobal('print', print); viewerPermissions = ['reports.project_profit']; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); [fetchJson, downloadReportWorkbook, print].forEach(mock => mock.mockReset()); });

const pair = (withoutWages: number, withWages: number) => ({ withoutWages: String(withoutWages), withWages: String(withWages) });

/** 10 rings for 6,800,000 and 4,000,000 of piecework; 7 are sold for 17,400,000 and 3 stand in stock */
const finished = (over: Partial<ProjectProfitRow> = {}): ProjectProfitRow => ({
  projectId: 7, projectCode: 'PRJ-7', title: 'انگشتر فیروزه', customerName: 'مشتری آزمون', status: 'completed', finished: true,
  cost: { materials: '5000000', waste: '500000', expenses: '1300000', workInProgress: '0', wages: '4000000', ...pair(6_800_000, 10_800_000) },
  sales: { linked: '9000000', otherGoods: '0', estimated: '8400000', total: '17400000' },
  soldCost: pair(4_760_000, 7_560_000), wastedCost: pair(0, 0), otherOutCost: pair(0, 0), inStockCost: pair(2_040_000, 3_240_000), profit: pair(12_640_000, 9_840_000), gap: null,
  products: [{
    itemId: 1, code: 'R-1', name: 'انگشتر', unit: 'عدد', planned: '10', delivered: '10', sentBack: '0', soldLinked: '4', soldEstimated: '3', wasted: '0', wastedEstimated: '0', otherOut: '0', inStock: '3',
    sales: '17400000', unitCost: pair(680_000, 1_080_000), profit: pair(12_640_000, 9_840_000),
  }],
  notes: { issues: 3, issuesWithoutCost: 0, wageLogs: 2, unratedInvoices: [], withdrawnByHand: '0', clearedDifference: '0', correctedUnevenly: false }, ...over,
});

const running = finished({
  projectId: 8, projectCode: 'PRJ-8', title: 'گردنبند عقیق', status: 'in_progress', finished: false, gap: 'unfinished',
  cost: { materials: '900000', waste: '0', expenses: '0', workInProgress: '0', wages: '100000', ...pair(900_000, 1_000_000) },
  sales: { linked: '0', otherGoods: '0', estimated: '0', total: '0' },
  soldCost: null, wastedCost: null, otherOutCost: null, inStockCost: null, profit: null, products: [],
  notes: { issues: 1, issuesWithoutCost: 1, wageLogs: 1, unratedInvoices: [], withdrawnByHand: '0', clearedDifference: '0', correctedUnevenly: false },
});

const report = (over: Partial<ProjectProfitReport> = {}): ProjectProfitReport => ({
  rows: [finished(), running], total: 2, page: 1, limit: 50,
  totals: { projects: 2, withProfit: 1, cost: pair(7_700_000, 11_800_000), wages: '4100000', sales: '17400000', estimatedSales: '8400000', profit: pair(12_640_000, 9_840_000) },
  ...over,
});

const reportCalls = () => fetchJson.mock.calls.map(([url]) => String(url)).filter(url => url.startsWith('/reports/project-profit'));

const withClient = (node: React.ReactNode, path = '/') => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
  </QueryClientProvider>
);

function open(answer: (url: string) => ProjectProfitReport | Promise<ProjectProfitReport>) {
  fetchJson.mockImplementation((url: string) => (String(url).startsWith('/reports/project-profit') ? Promise.resolve(answer(String(url))) : Promise.resolve([])));
  return render(withClient(<Routes><Route path="/management-reports/:tab" element={<ManagementReportsPage />} /></Routes>, '/management-reports/project-profit'));
}

const cellsOf = (row: HTMLElement) => within(row).getAllByRole('cell').map(cell => cell.textContent);

describe('project profit: lines and Excel (v12)', () => {
  it('writes the cost down to its two totals, for all the units and for one', () => {
    expect(projectCostLines(finished()).map(line => [line.label, Number(line.amount), Number(line.perUnit)])).toEqual([
      ['مواد مصرف‌شده', 5_000_000, 500_000], ['ضایعات مواد', 500_000, 50_000], ['هزینه‌های ثبت‌شده با نام پروژه', 1_300_000, 130_000],
      ['بهای ۱۰ عدد، بی دستمزد', 6_800_000, 680_000], ['دستمزد (کارمزد ثبت‌شده)', 4_000_000, 400_000], ['بهای ۱۰ عدد، با دستمزد', 10_800_000, 1_080_000],
    ]);
    // before the end there is no cost of one unit, and an amount put on the project by hand is named
    const lines = projectCostLines({ ...running, cost: { ...running.cost, workInProgress: '50000' } });
    expect(lines.map(line => line.label)).toEqual([
      'مواد مصرف‌شده', 'هزینه‌های ثبت‌شده با نام پروژه', 'ثبت دستی روی «کالای در جریان ساخت»', 'هزینه تا امروز، بی دستمزد', 'دستمزد (کارمزد ثبت‌شده)', 'هزینه تا امروز، با دستمزد',
    ]);
    expect(lines.every(line => line.perUnit === null)).toBe(true);
    expect(projectCostLines({ ...running, cost: { ...running.cost, workInProgress: '-50000' } })[2].label).toBe('منتقل‌شده به پروژهٔ دیگر با سند دستی');
    // two products share the cost, so one unit of the whole means nothing
    const [ring] = finished().products;
    expect(projectCostLines(finished({ products: [ring, { ...ring, itemId: 2 }] }))[3]).toMatchObject({ label: 'هزینهٔ پروژه، بی دستمزد', perUnit: null });
  });

  it('says that fixed pay is left out, and how the estimate works only where there is one', () => {
    expect(projectProfitExplanations(finished()).join(' ')).toMatch(/حقوق ثابت، عیدی و بیمه.*برآورد/);
    expect(projectProfitExplanations(running).join(' ')).not.toContain('برآورد');
  });

  it('sends only the choices that are made', () => {
    expect(projectProfitSearch(defaultProjectProfitParams())).toBe('sort=newest&page=1&limit=50');
    expect(new URLSearchParams(projectProfitSearch({ search: ' انگشتر ', state: 'open', export: true })).toString()).toBe(new URLSearchParams({ search: 'انگشتر', state: 'open', export: 'true' }).toString());
  });

  it('puts every amount of the two sheets under its own column', () => {
    const sheet = projectProfitSheet(report(), { search: '', state: null });
    const at = (cells: readonly unknown[] | undefined, column: string) => cells?.[sheet.columns.indexOf(column)];
    expect(sheet.rows.map(cells => cells.length)).toEqual([sheet.columns.length, sheet.columns.length]);
    expect(sheet.totals).toHaveLength(sheet.columns.length);
    expect(['مواد', 'هزینه با دستمزد', 'جمع فروش', 'سود با دستمزد'].map(column => at(sheet.rows[0], column))).toEqual([5_000_000, 10_800_000, 17_400_000, 9_840_000]);
    expect(['وضعیت', 'سود بی دستمزد'].map(column => at(sheet.rows[1], column))).toEqual(['در حال انجام', '']);
    expect(at(sheet.rows[1], 'توضیح')).toBe('پروژه ناتمام است. ۱ ردیف از مواد این پروژه بهایی ندارد و با مبلغ صفر شمرده شده است.');
    expect(['مواد', 'هزینه بی دستمزد', 'کارمزد', 'فروش فاکتورهای پروژه', 'جمع فروش', 'سود بی دستمزد'].map(column => at(sheet.totals, column))).toEqual([5_900_000, 7_700_000, 4_100_000, 9_000_000, 17_400_000, 12_640_000]);
    // the profit can be followed in the file: the sales less the cost of what was sold and of what went to waste
    const wasted = projectProfitSheet(report({ rows: [finished({ wastedCost: pair(680_000, 1_080_000), otherOutCost: pair(1_000, 2_000), profit: pair(11_960_000, 8_760_000) })] }), { search: '', state: null });
    for (const [wages, other] of [['بی دستمزد', 1_000], ['با دستمزد', 2_000]] as const) {
      const [sales, sold, lost, profit] = ['جمع فروش', `بهای فروخته‌شده ${wages}`, `بهای محصول ضایع‌شده ${wages}`, `سود ${wages}`].map(column => Number(at(wasted.rows[0], column)));
      expect([lost > 0, sales - sold - lost], wages).toEqual([true, profit]);
      expect(at(wasted.rows[0], `بهای خروج دیگر ${wages}`)).toBe(other);
    }
    expect(sheet.meta).toEqual([['پروژه‌ها', 'همه'], ['مبلغ‌ها', 'ریال']]);

    const products = projectProfitProductSheet(report(), { search: 'انگشتر', state: 'finished' });
    expect(products.rows).toEqual([['PRJ-7', 'انگشتر فیروزه', 'R-1', 'انگشتر', 'عدد', 10, 10, 0, 4, 3, 0, 0, 0, 3, 680_000, 1_080_000, 17_400_000, 12_640_000, 9_840_000]]);
    expect(products.columns).toHaveLength(products.rows[0].length);
    expect(products.meta).toEqual([['پروژه‌ها', 'تمام‌شده'], ['جست‌وجو', 'انگشتر'], ['مبلغ‌ها', 'ریال']]);
    expect(projectProfitFileName('2026-12-23')).toBe('سود-پروژه‌ها-۱۴۰۵-۱۰-۰۲.xlsx');
  });
});

describe('project profit tab (v12)', () => {
  it('is read again after a document, a settlement and a changed project link', async () => {
    for (const preset of ['documentChange', 'settlementChange', 'documentProjectChange'] as const) {
      const client = new QueryClient();
      const keys = [QUERY_KEYS.reports.projectProfit(defaultProjectProfitParams()), QUERY_KEYS.reports.projectProfitOf(7, 'completed:3')];
      keys.forEach(key => client.setQueryData(key, {}));
      await invalidatePreset(client, preset);
      expect(keys.map(key => client.getQueryState(key)?.isInvalidated), preset).toEqual([true, true]);
    }
  });

  it('opens only with its own key', () => {
    expect(canOpenPage('/management-reports/project-profit', { permissions: ['reports.project_profit'] })).toBe(true);
    for (const key of ['reports.sales', 'reports.inventory_value', 'projects.view', 'accounting.reports']) expect(canOpenPage('/management-reports/project-profit', { permissions: [key] }), key).toBe(false);
  });

  it('shows a profit for the finished project and only the figures so far for the running one', async () => {
    open(() => report());
    const table = await screen.findByRole('table', { name: 'سود به تفکیک پروژه' });
    const [first, second, totals] = within(table).getAllByRole('row').slice(1);
    expect(cellsOf(first).slice(2)).toEqual(['۶٬۸۰۰٬۰۰۰', '۴٬۰۰۰٬۰۰۰', '۱۷٬۴۰۰٬۰۰۰برآورد: ۸٬۴۰۰٬۰۰۰', '۱۲٬۶۴۰٬۰۰۰', '۹٬۸۴۰٬۰۰۰']);
    expect(cellsOf(second).slice(1)).toEqual(['در حال انجامپروژه ناتمام است۱ نکته در جزئیات', '۹۰۰٬۰۰۰', '۱۰۰٬۰۰۰', '۰', '—', '—']);
    expect(cellsOf(totals)).toEqual(['جمع همه ردیف‌ها (۲ پروژه)', '۷٬۷۰۰٬۰۰۰', '۴٬۱۰۰٬۰۰۰', '۱۷٬۴۰۰٬۰۰۰', '۱۲٬۶۴۰٬۰۰۰', '۹٬۸۴۰٬۰۰۰']);
    expect(screen.getAllByText('از ۱ پروژهٔ تمام‌شده که فروش دارد')).toHaveLength(2);
    // the page of a project is another section: without its key the name is no link
    expect(within(first).queryByRole('link')).toBeNull();
  });

  it('opens a row to the figures of the project, and links to its page for a holder of the projects section', async () => {
    viewerPermissions = ['reports.project_profit', 'projects.view'];
    open(() => report());
    expect((await screen.findByRole('link', { name: 'انگشتر فیروزه' })).getAttribute('href')).toBe('/projects/7');
    expect(screen.queryByRole('table', { name: 'هزینهٔ پروژه' })).toBeNull();
    const toggle = screen.getByRole('button', { name: 'جزئیات سود انگشتر فیروزه' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const profit = screen.getByRole('table', { name: 'سود پروژه' });
    expect(within(profit).getAllByRole('row').slice(1).map(cellsOf)).toEqual([
      ['جمع فروش', '۱۷٬۴۰۰٬۰۰۰', '۱۷٬۴۰۰٬۰۰۰'], ['منهای بهای کالای فروخته‌شده', '۴٬۷۶۰٬۰۰۰', '۷٬۵۶۰٬۰۰۰'],
      ['سود یا زیان', '۱۲٬۶۴۰٬۰۰۰', '۹٬۸۴۰٬۰۰۰'], ['مانده در انبار، به بهای تمام‌شده', '۲٬۰۴۰٬۰۰۰', '۳٬۲۴۰٬۰۰۰'],
    ]);
    const product = within(screen.getByRole('table', { name: 'محصول‌های پروژه' })).getAllByRole('row')[1];
    expect(cellsOf(product).slice(1, 4)).toEqual(['۱۰از ۱۰ عدد', '۷برآورد: ۳', '۳']);
    fireEvent.click(toggle);
    expect(screen.queryByRole('table', { name: 'سود پروژه' })).toBeNull();
  });

  it('prints under the name what the details would warn of, and hides the count of them on paper', async () => {
    open(() => report());
    const text = await screen.findByText(/۱ ردیف از مواد این پروژه بهایی ندارد/);
    expect(text.className).toContain('hidden print:block');
    expect(screen.getByText('۱ نکته در جزئیات').className).toContain('no-print');
  });

  it('asks for the typed search once, from the first page, and for the other choices at once', async () => {
    open(url => report({ total: 120, page: Number(new URLSearchParams(url.split('?')[1]).get('page')) }));
    fireEvent.click(await screen.findByRole('button', { name: 'صفحه بعد' }));
    await waitFor(() => expect(reportCalls().at(-1)).toContain('page=2'));
    fireEvent.change(screen.getByRole('combobox', { name: 'پروژه‌ها' }), { target: { value: 'finished' } });
    await waitFor(() => expect(reportCalls().at(-1)).toBe('/reports/project-profit?state=finished&sort=newest&page=1&limit=50'));
    const before = reportCalls().length;
    const search = screen.getByRole('searchbox', { name: 'جست‌وجوی پروژه' });
    for (const text of ['a', 'ab', 'abc']) fireEvent.change(search, { target: { value: text } });
    await waitFor(() => expect(reportCalls().at(-1)).toBe('/reports/project-profit?state=finished&sort=newest&page=1&limit=50&search=abc'));
    expect(reportCalls()).toHaveLength(before + 1);
  });

  it('writes every project of the choice to the Excel file and the print', async () => {
    const all = report({ rows: [finished(), running, finished({ projectId: 9, title: 'پروژهٔ صفحهٔ دوم' })], total: 3 });
    open(url => (url.includes('export=true') ? all : report({ total: 3, limit: 2 })));
    await screen.findByRole('table', { name: 'سود به تفکیک پروژه' });
    fireEvent.click(screen.getByRole('button', { name: /اکسل/ }));
    await waitFor(() => expect(downloadReportWorkbook).toHaveBeenCalledTimes(1));
    expect(reportCalls().at(-1)).toBe('/reports/project-profit?sort=newest&export=true');
    const [sheets] = downloadReportWorkbook.mock.calls[0] as [Array<{ name: string; rows: unknown[] }>];
    expect(sheets.map(sheet => [sheet.name, sheet.rows.length])).toEqual([['سود پروژه‌ها', 3], ['محصول‌ها', 2]]);
    print.mockImplementation(() => { expect(screen.getByText('پروژهٔ صفحهٔ دوم')).toBeTruthy(); });
    fireEvent.click(screen.getByRole('button', { name: /چاپ/ }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
  });

  it('names the rows on screen by the choice they answer while the next one loads', async () => {
    let answerNext: (value: ProjectProfitReport) => void = () => undefined;
    open(url => (url.includes('state=open') ? new Promise(resolve => { answerNext = resolve; }) : report()));
    await screen.findByRole('table', { name: 'سود به تفکیک پروژه' });
    fireEvent.change(screen.getByRole('combobox', { name: 'پروژه‌ها' }), { target: { value: 'open' } });
    await waitFor(() => expect(reportCalls().at(-1)).toContain('state=open'));
    expect(screen.getByTestId('report-print-header').textContent).toContain('همه');
    answerNext(report({ rows: [running], total: 1 }));
    await waitFor(() => expect(screen.getByTestId('report-print-header').textContent).toContain('ناتمام'));
    expect(screen.queryByText('انگشتر فیروزه')).toBeNull();
  });
});

describe('profit card of a project page (v12)', () => {
  const card = (project = { id: 7, status: 'completed', version: 3 }) => withClient(<ProjectProfitCard project={project} />);

  it('is not there, and asks nothing, without the key', () => {
    viewerPermissions = ['projects.view', 'accounting.reports'];
    render(card());
    expect(screen.queryByText('هزینه و سود این پروژه')).toBeNull();
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it('shows the cost of one unit and the profit of a finished project', async () => {
    const [ring] = finished().products;
    fetchJson.mockResolvedValue(finished({ wastedCost: pair(680_000, 1_080_000), products: [{ ...ring, sentBack: '2' }] }));
    render(card());
    const cost = await screen.findByRole('table', { name: 'هزینهٔ پروژه' });
    expect(fetchJson.mock.calls.map(([url]) => url)).toEqual(['/reports/project-profit/7']);
    expect(within(cost).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['هزینه', 'جمع (ریال)', 'هر عدد (ریال)']);
    expect(cellsOf(within(cost).getAllByRole('row').at(-1)!)).toEqual(['بهای ۱۰ عدد، با دستمزد', '۱۰٬۸۰۰٬۰۰۰', '۱٬۰۸۰٬۰۰۰']);
    expect(screen.getByText('منهای بهای محصولی که ضایع شد')).toBeTruthy();
    expect(screen.getByText('پس از کسر ۲ برگشت به کارگاه')).toBeTruthy();
    expect(screen.queryByText('تا امروز')).toBeNull();
  });

  it('warns of a cost without materials only when none was put on the project by hand either', () => {
    const bare = finished({ notes: { ...finished().notes, issues: 0 } });
    expect(projectProfitWarnings(bare).join(' ')).toContain('هیچ ماده‌ای');
    expect(projectProfitWarnings({ ...bare, cost: { ...bare.cost, workInProgress: '5000000' } })).toEqual([]);
  });

  it('is dark where its figures are: they follow the device, the rest of the page does not', async () => {
    fetchJson.mockResolvedValue(finished({ otherOutCost: pair(680_000, 1_080_000) }));
    render(card());
    const section = screen.getByRole('region', { name: 'هزینه و سود این پروژه' });
    expect(section.className).toMatch(/(^| )dark:bg-slate-800( |$)/);
    expect(within(section).getByRole('heading').className).toContain('dark:text-white');
    expect(await screen.findByText('خروج دیگر، به بهای تمام‌شده')).toBeTruthy();
  });

  it('shows where the cost stands before the first sale, without a profit', async () => {
    fetchJson.mockResolvedValue(finished({
      gap: 'nothing_sold', profit: null, soldCost: pair(0, 0), wastedCost: pair(680_000, 1_080_000), inStockCost: pair(6_120_000, 9_720_000),
      notes: { ...finished().notes, clearedDifference: '4000', correctedUnevenly: true },
    }));
    render(card());
    const table = await screen.findByRole('table', { name: 'بهای محصول‌های پروژه' });
    expect(within(table).getAllByRole('row').slice(1).map(cellsOf)).toEqual([['محصولی که ضایع شد', '۶۸۰٬۰۰۰', '۱٬۰۸۰٬۰۰۰'], ['مانده در انبار، به بهای تمام‌شده', '۶٬۱۲۰٬۰۰۰', '۹٬۷۲۰٬۰۰۰']]);
    expect(screen.queryByText('سود یا زیان')).toBeNull();
    expect(screen.getByText(/۴٬۰۰۰ ریال از «اختلاف بهای تولید»/)).toBeTruthy();
    expect(screen.getByText(/بهای خرید مواد این پروژه \(قیمت آن‌ها یا هزینه‌ای مثل کرایه\) پس از ورود همه یا بخشی از محصول‌ها به انبار عوض شده است/)).toBeTruthy();
  });

  it('marks the figures of a running project as so far, says why there is no profit, and warns', async () => {
    fetchJson.mockResolvedValue(running);
    render(card({ id: 8, status: 'in_progress', version: 1 }));
    expect(await screen.findByText('تا امروز')).toBeTruthy();
    expect(screen.getByText(/پروژه هنوز تمام نشده است/)).toBeTruthy();
    expect(screen.getByText(/۱ ردیف از مواد این پروژه بهایی ندارد/)).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'سود پروژه' })).toBeNull();
  });

  it('reads the profit again when the project was saved, and never shows that of another project', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = (project: { id: number; status: string; version: number }) => <QueryClientProvider client={client}><ProjectProfitCard project={project} /></QueryClientProvider>;
    let hold = false;
    fetchJson.mockImplementation((url: string) => (hold ? new Promise(() => undefined) : Promise.resolve(url.endsWith('/7') ? finished() : running)));
    const view = render(page({ id: 7, status: 'in_progress', version: 3 }));
    await screen.findByRole('table', { name: 'هزینهٔ پروژه' });
    view.rerender(page({ id: 7, status: 'completed', version: 4 }));
    await waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('table', { name: 'هزینهٔ پروژه' })).toBeTruthy();
    hold = true;
    view.rerender(page({ id: 8, status: 'in_progress', version: 1 }));
    await waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('table', { name: 'هزینهٔ پروژه' })).toBeNull();
  });

  it('says so when the figures do not come', async () => {
    fetchJson.mockRejectedValue(new Error('down'));
    render(card());
    expect(await screen.findByText('سود پروژه حساب نشد')).toBeTruthy();
  });
});
