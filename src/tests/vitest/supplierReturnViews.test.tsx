import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import InvoicePrintView from '../../components/InvoicePrintView';
import { PurchaseReportTable } from '../../components/reports/purchases/PurchaseReportTable';
import { PurchaseSummary } from '../../components/reports/purchases/PurchaseSummary';
import type { ReportMoney } from '../../hooks/reports/useReportMoney';
import { purchaseReportSheet, type PurchaseReport } from '../../lib/reports/purchaseReport';
import { formatPersianPrice } from '../../utils';
import { renderWithQuery } from './helpers/queryWrapper';

/** v12: goods that went back to their supplier, on paper and in the purchase report */
afterEach(() => { cleanup(); });

const money = { label: 'ریال', format: (v: unknown) => (v === null || v === undefined ? '—' : String(v)) } as unknown as ReportMoney;
const RETURNED = /برگشت/;
const report = (returned: boolean): PurchaseReport => {
  const amounts = {
    documentCount: 1, quantity: '10', gross: '1000', discount: '0', correction: '0', voidedCount: 0, voidedQuantity: '0', voidedAmount: '0', laterVoidedCount: 0,
    returnCount: returned ? 1 : 0, returnQuantity: returned ? '3' : '0', returnAmount: returned ? '300' : '0', net: returned ? '700' : '1000', averageUnitPrice: '100',
  };
  return {
    range: { from: '2026-12-01', to: '2026-12-20' }, currency: 'all', groupBy: 'item', thenBy: null, period: 'month', total: 1, page: 1, limit: 50, comparison: null,
    ledger: null, ledgerUnavailable: 'no_access', unconvertedDocuments: 0, topSuppliers: [], topItems: [], totals: amounts,
    rows: [{ ...amounts, group: { key: '7', label: 'نخ', code: 'R-7', unit: 'متر' }, then: null, previousNet: null, changePercent: null }],
  } as unknown as PurchaseReport;
};

describe('goods that went back to their supplier', () => {
  it('have columns of their own in the purchase report and its sheet, beside what was bought', () => {
    render(<><PurchaseSummary report={report(true)} money={money} /><PurchaseReportTable report={report(true)} money={money} onPage={() => {}} /></>);
    expect(screen.getByText(/۱ برگشت از خرید: 300/)).toBeTruthy();
    expect(screen.getAllByRole('columnheader', { name: RETURNED })).toHaveLength(2);
    const sheet = purchaseReportSheet(report(true));
    const columns = sheet.columns.flatMap((name, index) => (RETURNED.test(name) ? [index] : []));
    expect(columns.map(index => [sheet.rows[0][index], sheet.totals?.[index]])).toEqual([[3, 3], [300, 300]]);
    expect(sheet.rows[0]).toHaveLength(sheet.columns.length);
    expect(sheet.totals).toHaveLength(sheet.columns.length);
  });

  it('take no room in a period without one', () => {
    render(<><PurchaseSummary report={report(false)} money={money} /><PurchaseReportTable report={report(false)} money={money} onPage={() => {}} /></>);
    expect(screen.queryAllByRole('columnheader', { name: RETURNED })).toHaveLength(0);
    expect(purchaseReportSheet(report(false)).columns.filter(name => RETURNED.test(name))).toEqual([]);
  });

  it('are printed with their supplier, the receipt they came with and what the debt went down by', () => {
    renderWithQuery(<InvoicePrintView printedDoc={{
      id: 9, type: 'purchase_return', status: 'final', currency: 'IRR', ref_number: '12', date: '2026-12-20', buyer_name: 'پخش نخ', returnOfRefNumber: '845',
      items: [{ name: 'نخ', quantity: 3, unit_price: 100, discount: 0 }], totalAmount: 300, vatAmount: 0, payableAmount: 300,
    }} />);
    expect(screen.getAllByText(/سند برگشت از خرید/).length).toBeGreaterThan(0);
    expect(screen.getByText('پخش نخ')).toBeTruthy();
    expect(screen.getByText('از سند خرید:', { exact: false }).textContent).toContain('۸۴۵');
    expect(screen.getByText('امضاء تأمین‌کننده / تحویل‌گیرنده')).toBeTruthy();
    expect(screen.queryByText(/فروشنده/)).toBeNull();
    expect(screen.getByText('مبلغی که از بدهی کم شد:', { exact: false }).parentElement?.textContent).toContain(formatPersianPrice(300));
  });
});
