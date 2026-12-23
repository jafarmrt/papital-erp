import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  defaultInventoryValueParams, inventoryCostText, inventoryLastOutText, inventoryValueFileName, inventoryValueMeta, inventoryValueSearch, inventoryValueSheet, inventoryWarehouseSheets,
  type InventoryValueReport, type InventoryValueRow,
} from '../../lib/reports/inventoryValueReport';
import { canOpenPage } from '../../lib/permissions/pageAccess';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { QUERY_KEYS } from '../../lib/queryKeys';

/** v12: the tab «ارزش انبار» of «گزارش‌های مدیریتی»: its list, its Excel file and the print of every row */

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
const toastError = vi.hoisted(() => vi.fn());
vi.mock('react-hot-toast', () => { const toast = { error: toastError, success: vi.fn() }; return { default: toast, toast }; });

import ManagementReportsPage from '../../pages/ManagementReportsPage';

const print = vi.fn();
beforeEach(() => { vi.stubGlobal('print', print); viewerPermissions = ['reports.inventory_value']; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); [fetchJson, downloadReportWorkbook, toastError, print].forEach(mock => mock.mockReset()); });

const row = (over: Partial<InventoryValueRow> = {}): InventoryValueRow => ({
  itemId: 1, code: 'S-1', name: 'سنگ فیروزه', unit: 'عدد', category: 'سنگ', deleted: false, quantity: '10', warehouses: [{ code: 'MAIN', name: 'انبار اصلی', quantity: '10' }],
  unitCost: '400000', value: '4000000', lastCost: { kind: 'purchase', date: '2026-11-03', ref: 'REC-7' }, lastOut: '2026-11-21', firstIn: '2026-10-23', idleDays: 32, ...over,
});

const both: InventoryValueRow['warehouses'] = [{ code: 'MAIN', name: 'انبار اصلی', quantity: '3' }, { code: 'SHOP', name: 'فروشگاه', quantity: '2' }];
const uncosted = row({
  itemId: 2, code: 'B-2', name: 'مهره', quantity: '5', warehouses: both, unitCost: '0', value: '0', lastCost: null, lastOut: null, firstIn: '2026-12-22', idleDays: 1, deleted: true,
});

const report = (over: Partial<InventoryValueReport> = {}): InventoryValueReport => ({
  asOf: '2026-12-23', warehouse: null, rows: [row(), uncosted], total: 2, page: 1, limit: 50,
  totals: { itemCount: 2, value: '4000000', withoutCost: 1, negative: 0, costDiffers: 0 },
  warehouses: [{ code: 'MAIN', name: 'انبار اصلی', itemCount: 2, value: '4000000' }, { code: 'SHOP', name: 'فروشگاه', itemCount: 1, value: '0' }],
  ledger: {
    reportNet: '4000000', approved: '3000000', draft: '1000000', ledgerTotal: '4000000', difference: '0', accounts: [{ code: '1401', name: 'مواد اولیه' }],
    voided: { rows: [], rowCount: 0, difference: '0' }, unexplained: '0', tolerance: 1,
  },
  workInProgress: { account: { code: '1404', name: 'کار در جریان ساخت' }, approved: '0', draft: '700000', total: '700000' },
  ledgerUnavailable: null, ...over,
});

const reportCalls = () => fetchJson.mock.calls.map(([url]) => String(url)).filter(url => url.startsWith('/reports/inventory-value'));

function open(answer: (url: string) => InventoryValueReport | Promise<InventoryValueReport>) {
  fetchJson.mockImplementation((url: string) => (String(url).startsWith('/reports/inventory-value')
    ? Promise.resolve(answer(String(url)))
    : Promise.resolve(String(url).startsWith('/categories') ? [{ name: 'سنگ', type: 'raw' }] : [])));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/management-reports/inventory-value']}>
        <Routes><Route path="/management-reports/:tab" element={<ManagementReportsPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('stock value report: texts and Excel (v12)', () => {
  it('says where the cost comes from and when something last left', () => {
    expect(inventoryCostText(row())).toBe('خرید، ۱۴۰۵/۰۸/۱۲');
    expect(inventoryCostText(row({ lastCost: { kind: 'item_card', date: null, ref: null } }))).toBe('کارت کالا');
    expect(inventoryCostText(uncosted)).toBe('بی بها');
    // goods that only came back have a cost, but no movement that brought it
    expect(inventoryCostText(row({ lastCost: null }))).toBe('نامشخص');
    expect(inventoryLastOutText({ lastOut: '2026-11-21' })).toBe('۱۴۰۵/۰۸/۳۰');
    expect(inventoryLastOutText({ lastOut: null })).toBe('خروجی نداشته');
  });

  it('sends only the filters that are chosen', () => {
    expect(inventoryValueSearch({ asOf: '2026-12-23', warehouse: null, category: '', idle: 90, sort: 'value' })).toBe('asOf=2026-12-23&idle=90&sort=value');
    // the server names the chosen warehouse, also on a day it holds nothing
    const empty = report({ warehouse: { code: 'TEMP', name: 'انبار موقت' } });
    expect(inventoryValueMeta(empty, { warehouse: 'TEMP', category: 'سنگ', idle: 90 })).toEqual([
      ['موجودی پایان روز', '۱۴۰۵/۱۰/۰۲'], ['انبار', 'انبار موقت'], ['آخرین خروج', 'خروج از هر انباری که باشد شمرده می‌شود'], ['دسته کالا', 'سنگ'], ['بی خروج', '۹۰ روز یا بیشتر'],
    ]);
  });

  it('puts every amount of the sheet under its own column, with the ledger under the total', () => {
    const sheet = inventoryValueSheet(report(), {});
    const value = sheet.columns.indexOf('ارزش (ریال)');
    expect(sheet.columns.slice(4, 7)).toEqual(['مقدار در انبار اصلی', 'مقدار در فروشگاه', 'مقدار']);
    expect(sheet.rows[1].slice(0, value + 2)).toEqual(['B-2', 'مهره (حذف‌شده)', 'سنگ', 'عدد', 3, 2, 5, 0, 0, 'بی بها']);
    expect(sheet.rows.map(cells => cells.length)).toEqual([sheet.columns.length, sheet.columns.length]);
    expect(sheet.totals?.[value]).toBe(4_000_000);
    expect(sheet.footer?.map(cells => [cells[0], cells[value]])).toEqual([
      ['حساب‌های موجودی در دفتر کل', 4_000_000], ['تفاوت با دفتر کل', 0], ['مواد در دست پروژه‌ها (بیرون از جمع)', 700_000],
    ]);
    const none = report({ workInProgress: { account: { code: '1404', name: 'کار در جریان ساخت' }, approved: '0', draft: '0', total: '0' } });
    expect(inventoryValueSheet(none, {}).footer).toHaveLength(2);
    expect(inventoryValueFileName('2026-12-23')).toBe('ارزش-انبار-۱۴۰۵-۱۰-۰۲.xlsx');
  });

  it('splits by warehouse only when the goods stand in more than one and none is chosen', () => {
    expect(inventoryWarehouseSheets(report(), {})[0].rows).toEqual([['انبار اصلی', 2, 4_000_000], ['فروشگاه', 1, 0]]);
    expect(inventoryWarehouseSheets(report(), { warehouse: 'SHOP' })).toEqual([]);
    const one = report({ warehouses: report().warehouses.slice(0, 1) });
    expect(inventoryWarehouseSheets(one, {})).toEqual([]);
    expect(inventoryValueSheet(one, {}).columns.filter(c => c.startsWith('مقدار'))).toEqual(['مقدار']);
  });
});

describe('stock value tab (v12)', () => {
  it('is read again after a stock count, a transfer and a change of an item', async () => {
    for (const preset of ['inventoryChange', 'itemChange', 'documentChange'] as const) {
      const client = new QueryClient();
      const key = QUERY_KEYS.reports.inventoryValue(defaultInventoryValueParams('2026-12-23'));
      client.setQueryData(key, report());
      await invalidatePreset(client, preset);
      expect(client.getQueryState(key)?.isInvalidated, preset).toBe(true);
    }
  });

  it('opens only with its own key', () => {
    expect(canOpenPage('/management-reports/inventory-value', { permissions: ['reports.inventory_value'] })).toBe(true);
    for (const other of ['reports.sales', 'reports.purchases', 'accounting.reports', 'inventory.view']) {
      expect(canOpenPage('/management-reports/inventory-value', { permissions: [other] })).toBe(false);
    }
  });

  it('shows the stock, its value, the ledger and what has no cost', async () => {
    open(() => report());
    const table = await screen.findByRole('table', { name: 'ارزش انبار به تفکیک کالا' });
    const [stone, bead] = within(table).getAllByRole('row').slice(1, 3).map(r => r.textContent ?? '');
    for (const text of ['سنگ فیروزه', 'S-۱', '۱۰ عدد', '۴۰۰٬۰۰۰', '۴٬۰۰۰٬۰۰۰', 'خرید، ۱۴۰۵/۰۸/۱۲', '۱۴۰۵/۰۸/۳۰', '۳۲ روز بی خروج']) expect(stone).toContain(text);
    for (const text of ['(حذف‌شده)', 'انبار اصلی: ۳', 'فروشگاه: ۲', 'بی بها', 'خروجی نداشته']) expect(bead).toContain(text);
    expect(screen.getByText('۱ کالای موجود بهایی ندارد و با ارزش صفر شمرده شده است.')).toBeTruthy();
    expect(screen.queryByText(/موجودی منفی/)).toBeNull();
    expect(screen.getByText('مواد در دست پروژه‌ها')).toBeTruthy();
    expect(screen.getByText(/با حساب‌های موجودی کالا در دفتر کل همین روز برابر است/)).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'ارزش انبار' }).getAttribute('aria-selected')).toBe('true');
  });

  it('warns when the card of an item holds another cost than its Kardex makes', async () => {
    open(() => report({ totals: { itemCount: 2, value: '4000000', withoutCost: 0, negative: 0, costDiffers: 3 } }));
    expect((await screen.findByText(/بهای ۳ کالا در کارت کالا/)).textContent).toContain('بررسی سلامت و تطبیق موجودی');
  });

  it('says why a day to come is refused, and keeps the general text for a lost connection', async () => {
    const reason = 'تاریخ گزارش پس از امروز است؛ موجودی و ارزش انبار فقط تا امروز معلوم است.';
    const refused = Object.assign(new Error(reason), { status: 422 });
    open(() => Promise.reject(refused));
    expect((await screen.findByRole('alert')).textContent).toContain(reason);
    expect(screen.queryByText(/اتصال اینترنت/)).toBeNull();
    cleanup();
    open(() => Promise.reject(new Error('Failed to fetch')));
    expect((await screen.findByRole('alert')).textContent).toContain('اتصال اینترنت');
  });

  it('keeps the chosen warehouse by its name on a day it is empty and on a day that is refused', async () => {
    let down = false;
    open(url => {
      if (down) return Promise.reject(new Error('down'));
      if (url.includes('warehouse=SHOP')) return report({ warehouse: { code: 'SHOP', name: 'فروشگاه' }, rows: [], total: 0, warehouses: report().warehouses.slice(0, 1) });
      return report();
    });
    await screen.findByText('سنگ فیروزه');
    const chosen = () => (screen.getByLabelText('انبار') as HTMLSelectElement).selectedOptions[0]?.textContent;
    fireEvent.change(screen.getByLabelText('انبار'), { target: { value: 'SHOP' } });
    await screen.findByText(/کالایی موجود نیست/);
    expect(chosen()).toBe('فروشگاه');
    down = true;
    fireEvent.click(screen.getByRole('button', { name: 'پایان سال قبل' }));
    await screen.findByRole('alert');
    expect(chosen()).toBe('فروشگاه');
  });

  it('asks again for the end of last year and for one warehouse, from the first page', async () => {
    open(url => report({ total: 60, page: url.includes('page=2') ? 2 : 1, warehouse: url.includes('warehouse=SHOP') ? { code: 'SHOP', name: 'فروشگاه' } : null }));
    await screen.findByText('سنگ فیروزه');
    expect(screen.getByText('انبار اصلی', { selector: 'p' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /بعد/ }));
    await waitFor(() => expect(reportCalls().at(-1)).toContain('page=2'));
    fireEvent.click(screen.getByRole('button', { name: 'پایان سال قبل' }));
    await waitFor(() => expect(reportCalls().at(-1)).toMatch(/asOf=\d{4}-03-(19|20)&.*page=1/));
    fireEvent.change(screen.getByLabelText('انبار'), { target: { value: 'SHOP' } });
    await waitFor(() => expect(reportCalls().at(-1)).toContain('warehouse=SHOP'));
    // one warehouse is chosen, so there is no card for each warehouse beside its total
    await waitFor(() => expect(screen.queryByText('انبار اصلی', { selector: 'p' })).toBeNull());
  });

  it('writes every row to the Excel file', async () => {
    open(url => (url.includes('export=true') ? report({ rows: [row(), uncosted, row({ itemId: 3, code: 'C-3' })], total: 3 }) : report({ total: 3 })));
    await screen.findByText('سنگ فیروزه');
    fireEvent.click(screen.getByRole('button', { name: /اکسل/ }));
    await waitFor(() => expect(downloadReportWorkbook).toHaveBeenCalledTimes(1));
    const [sheets, name] = downloadReportWorkbook.mock.calls[0] as [Array<{ name: string; rows: unknown[] }>, string];
    expect(sheets.map(s => [s.name, s.rows.length])).toEqual([['ارزش انبار', 3], ['به تفکیک انبار', 2]]);
    expect(name).toBe('ارزش-انبار-۱۴۰۵-۱۰-۰۲.xlsx');
    expect(reportCalls().at(-1)).not.toMatch(/page=|limit=/);
  });

  it('prints every row, and the page as it is when it holds them all', async () => {
    open(url => (url.includes('export=true') ? report({ rows: [row(), uncosted, row({ itemId: 3, code: 'C-3', name: 'ردیف صفحه دوم' })], total: 3 }) : report({ total: 3 })));
    await screen.findByText('سنگ فیروزه');
    print.mockImplementation(() => expect(screen.getByText('ردیف صفحه دوم')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /چاپ/ }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    fireEvent(window, new Event('afterprint'));
    await waitFor(() => expect(screen.queryByText('ردیف صفحه دوم')).toBeNull());
    cleanup();

    print.mockReset();
    fetchJson.mockReset();
    open(() => report());
    await screen.findByText('سنگ فیروزه');
    fireEvent.click(screen.getByRole('button', { name: /چاپ/ }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(reportCalls().some(url => url.includes('export=true'))).toBe(false);
  });

  it('never prints the rows of the choice before under the new one', async () => {
    let answer: (value: InventoryValueReport) => void = () => undefined;
    open(url => {
      if (!url.includes('category=')) return report();
      if (url.includes('export=true')) return report({ rows: [row({ name: 'ردیف دسته تازه' })], total: 1 });
      return new Promise(resolve => { answer = resolve; });
    });
    await screen.findByText('مهره');
    fireEvent.change(await screen.findByLabelText('دسته کالا'), { target: { value: 'سنگ' } });
    await waitFor(() => expect(reportCalls().at(-1)).toContain('category='));
    // the browser's own print meanwhile shows the rows on screen under their own choice
    expect(screen.getByTestId('report-print-header').textContent).not.toContain('دسته کالا');
    print.mockImplementation(() => {
      expect(screen.getByText('ردیف دسته تازه')).toBeTruthy();
      expect(screen.queryByText('مهره')).toBeNull();
      expect(screen.getByTestId('report-print-header').textContent).toContain('دسته کالا');
    });
    fireEvent.click(screen.getByRole('button', { name: /چاپ/ }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    answer(report());
  });

  it('says so when the rows for the print do not come', async () => {
    open(url => (url.includes('export=true') ? Promise.reject(new Error('down')) : report({ total: 3 })));
    await screen.findByText('سنگ فیروزه');
    fireEvent.click(screen.getByRole('button', { name: /چاپ/ }));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(print).not.toHaveBeenCalled();
  });
});
