import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});
vi.mock('../../components/reports/charts/ReportBarChart', () => ({ ReportBarChart: () => null }));

import { OpenBalanceCard } from '../../components/accounting/OpenBalanceCard';
import { KeyNumbersCard } from '../../components/dashboard/KeyNumbersCard';
import { AgingReportTab } from '../../components/reports/aging/AgingReportTab';
import { invalidateAfterAccountChange } from '../../hooks/accounting/accountingInvalidation';
import { agingBucketPercents, type AgingReport, type AgingTotals } from '../../lib/reports/agingReport';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { openBalanceOf, openBalancePath } from '../../lib/reports/openBalance';

/** v12: one definition of the receivables and payables, one number and the same words on both dashboards and the aging report */

afterEach(() => { cleanup(); fetchJson.mockReset(); });

const totals = (over: Partial<AgingTotals> = {}): AgingTotals => ({
  balance: '130000',
  buckets: { upTo30: '50000', upTo60: '0', upTo90: '0', upTo180: '100000', over180: '10000' },
  pastDue: '0',
  advance: '30000', draft: '20000', pendingCheques: '40000', bouncedCheques: '60000', partyCount: 6, chequesInDocuments: '15000', draftAdded: '50000', draftDeducted: '70000',
  ...over,
});
const report = (over: Partial<AgingReport> = {}): AgingReport => ({
  kind: 'receivable', asOf: '2026-12-22', currency: 'all', approvedOnly: false, sort: 'balance', rows: [], total: 0, page: 1, limit: 50,
  totals: totals(), bucketPercents: agingBucketPercents(totals().buckets), account: { code: '1201', name: 'بدهکاران تجاری' }, chequesApply: true, isToday: true, ...over,
});

function Address() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}
function show(ui: ReactNode, path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="*" element={<>{ui}<Address /></>} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const linesOf = (kind: string) => Array.from(screen.getByTestId(`open-balance-${kind}`).children).map(line => line.textContent);

describe('the open balance', () => {
  it('is the open documents and the cheques, not lowered by a prepayment', () => {
    expect(openBalanceOf('receivable', totals())).toEqual({
      kind: 'receivable', total: '245000', openDocuments: '160000', over90: '110000', pastDue: '0', pendingCheques: '40000', bouncedCheques: '60000', chequesInDocuments: '15000',
      advance: '30000', draftAdded: '50000', draftDeducted: '70000',
    });
    expect(openBalanceOf('payable', totals({ bouncedCheques: null, chequesInDocuments: null })).total).toBe('200000');
  });

  it('shows the same number and lines on the main dashboard, the accounting dashboard and the aging report', async () => {
    const open = openBalanceOf('receivable', totals());
    const lines = [
      'چک برگشتی: ۶۰٬۰۰۰ ریال', 'فاکتورهای باز: ۱۶۰٬۰۰۰ ریال، چک‌های وصول‌نشده: ۴۰٬۰۰۰ ریال',
      '۱۵٬۰۰۰ ریال از این چک‌ها به حساب مشتری برگشته و دوباره جمع نشده است',
      'شامل ۵۰٬۰۰۰ ریال در انتظار تأیید، پس از کسر ۷۰٬۰۰۰ ریال در انتظار تأیید', 'بدون ۳۰٬۰۰۰ ریال پیش‌دریافت از مشتریان',
    ];
    fetchJson.mockImplementation((url: string) => Promise.resolve(String(url).startsWith('/reports/aging') ? report() : { sales: null, money: null, receivables: open, unread: [] }));

    show(<KeyNumbersCard viewer={{ permissions: ['accounting.reports'] }} />);
    expect(await screen.findByText('۲۴۵٬۰۰۰ ریال')).toBeTruthy();
    expect(linesOf('receivable')).toEqual(lines);
    expect(screen.getByText('فاکتورهای بالای ۹۰ روز: ۱۱۰٬۰۰۰ ریال')).toBeTruthy();
    fireEvent.click(screen.getByRole('link'));
    expect(screen.getByText('/management-reports/aging?kind=receivable')).toBeTruthy();
    cleanup();

    show(<OpenBalanceCard kind="receivable" balance={open} canOpenReport />);
    expect(screen.getByText('مطالبات از مشتریان')).toBeTruthy();
    expect(screen.getByText('۲۴۵٬۰۰۰ ریال')).toBeTruthy();
    expect(linesOf('receivable')).toEqual(lines);
    cleanup();

    show(<AgingReportTab />);
    expect(await screen.findByText('۲۴۵٬۰۰۰ ریال')).toBeTruthy();
    expect(linesOf('receivable')).toEqual(lines);
  });

  it('opens the payables side of the aging report from the payables card, for the holder of the report key only', async () => {
    const open = openBalanceOf('payable', totals({ bouncedCheques: null, chequesInDocuments: '0', draftAdded: '0', draftDeducted: '0' }));
    show(<OpenBalanceCard kind="payable" balance={open} canOpenReport />);
    expect(linesOf('payable')).toEqual(['خریدهای باز: ۱۶۰٬۰۰۰ ریال، چک‌های ما که هنوز وصول نشده: ۴۰٬۰۰۰ ریال', 'بدون ۳۰٬۰۰۰ ریال پیش‌پرداخت به تأمین‌کنندگان']);
    fireEvent.click(screen.getByRole('link'));
    expect(screen.getByText(openBalancePath('payable'))).toBeTruthy();
    cleanup();

    show(<OpenBalanceCard kind="payable" balance={open} canOpenReport={false} />);
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();

    fetchJson.mockResolvedValue(report({ kind: 'payable' }));
    show(<AgingReportTab />, openBalancePath('payable'));
    await waitFor(() => expect(fetchJson.mock.calls.some(([url]) => String(url).includes('kind=payable'))).toBe(true));
    expect(fetchJson.mock.calls.some(([url]) => String(url).includes('kind=receivable'))).toBe(false);
  });

  it('is a dash while the account is not mapped, and has no line without an amount', () => {
    show(<OpenBalanceCard kind="receivable" balance={null} canOpenReport />);
    expect(screen.getByText('—')).toBeTruthy();
    cleanup();
    show(<OpenBalanceCard kind="receivable" balance={openBalanceOf('receivable', totals({ advance: '0', pendingCheques: '0', bouncedCheques: '0', chequesInDocuments: '0', draftAdded: '0', draftDeducted: '0' }))} canOpenReport />);
    expect(linesOf('receivable')).toEqual([]);
  });

  it('is not on the aging report of approved vouchers only, of a foreign currency or of a past day', async () => {
    for (const over of [{ approvedOnly: true }, { currency: 'USD', chequesApply: false }, { asOf: '2026-11-22', isToday: false }]) {
      fetchJson.mockResolvedValue(report(over));
      show(<AgingReportTab />);
      expect(await screen.findByText('جمع مطالبات سن‌دار')).toBeTruthy();
      expect(screen.queryByTestId('open-balance-receivable')).toBeNull();
      cleanup();
    }
  });

  it('is read again after an account or the account mapping changed', async () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries');
    await invalidateAfterAccountChange(client);
    const keys = spy.mock.calls.map(([options]) => JSON.stringify(options?.queryKey));
    expect(keys).toContain(JSON.stringify(QUERY_KEYS.accounting.summary()));
    expect(keys).toContain(JSON.stringify(QUERY_KEYS.reports.all));
  });
});
