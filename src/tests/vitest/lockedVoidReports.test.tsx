import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { PurchaseReportTable } from '../../components/reports/purchases/PurchaseReportTable';
import { PurchaseSummary } from '../../components/reports/purchases/PurchaseSummary';
import { SalesReportTable } from '../../components/reports/sales/SalesReportTable';
import { SalesSummary } from '../../components/reports/sales/SalesSummary';
import { VatDocumentSummary } from '../../components/reports/vat/VatDocumentSummary';
import { VatDocumentTable } from '../../components/reports/vat/VatDocumentTable';
import type { ReportMoney } from '../../hooks/reports/useReportMoney';
import type { ReportSheet } from '../../lib/reports/reportExport';
import { purchaseReportSheet, type PurchaseReport } from '../../lib/reports/purchaseReport';
import { salesReportSheet, type SalesReport } from '../../lib/reports/salesReport';
import type { VatDocumentRow, VatReport } from '../../lib/reports/vatReport';
import { vatReportSheets } from '../../lib/reports/vatReportSheets';

/** v12: the void of a document of a locked day has a column, a line and a sheet column of its own, and none without one */
afterEach(() => { cleanup(); });

const LABEL = /ابطال سند ماه قفل‌شده/;
const money = { label: 'ریال', format: (v: unknown) => (v === null || v === undefined ? '—' : String(v)) } as unknown as ReportMoney;
const range = { from: '2026-12-01', to: '2026-12-20' };
const base = {
  range, currency: 'all', groupBy: 'item', thenBy: null, period: 'month', total: 1, page: 1, limit: 50, comparison: null,
  ledger: null, ledgerUnavailable: 'no_access', unconvertedDocuments: 0,
};
const group = { key: '7', label: 'گردنبند', code: 'P-7', unit: 'عدد' };
const voids = { voidedCount: 1, voidedQuantity: '-4', voidedAmount: '-1200', laterVoidedCount: 0 };
const none = { voidedCount: 0, voidedQuantity: '0', voidedAmount: '0', laterVoidedCount: 0 };

const sales = (v: typeof voids, vat = v.voidedCount > 0 ? '-120' : '0'): SalesReport => {
  const amounts = {
    invoiceCount: 1, returnCount: 0, quantity: '1', returnQuantity: '0', gross: '500', discount: '0', net: '500', returnAmount: '0', ...v,
    netAfterReturns: '-700', cost: '-300', grossProfit: '-400', marginPercent: 57.1,
  };
  return {
    ...base, rows: [{ ...amounts, group, then: null, previousNetAfterReturns: null, changePercent: null }],
    totals: { ...amounts, vat: '50', returnVat: '0', serviceCharge: '0', voidedVat: vat, voidedServiceCharge: '0' }, topItems: [], topCustomers: [], costVisible: true,
  } as unknown as SalesReport;
};
const purchases = (v: typeof voids): PurchaseReport => {
  const amounts = { documentCount: 1, quantity: '1', gross: '500', discount: '0', correction: '0', ...v, net: '-700', averageUnitPrice: '500' };
  return {
    ...base, rows: [{ ...amounts, group, then: null, previousNet: null, changePercent: null }], totals: amounts, topSuppliers: [], topItems: [],
  } as unknown as PurchaseReport;
};
const vatRow = (voided: boolean): VatDocumentRow => ({
  id: 5, kind: 'sale', correctionId: null, voided, refNumber: '120', date: '2026-12-10', party: 'خریدار', currency: 'IRR', exchangeRate: null,
  netOwn: '1200', vatOwn: '120', net: '1200', vat: '120', percent: 10, expectedVatOwn: null, warning: null,
});
const vat = (withVoid: boolean): VatReport => {
  const amounts = {
    invoiceCount: 1, salesBase: '1200', salesVat: '120', returnCount: 0, returnBase: '0', returnVat: '0',
    voidedCount: withVoid ? 1 : 0, voidedBase: withVoid ? '-1200' : '0', voidedVat: withVoid ? '-120' : '0', laterVoidedCount: 0, netVat: withVoid ? '0' : '120',
  };
  return {
    range, list: 'all', rates: [{ ...amounts, key: '10', percent: 10 }], totals: amounts, warnings: { unconverted: 0, rate_mismatch: 0, rate_missing: 0 },
    ledger: null, comparison: null, documents: withVoid ? [vatRow(false), vatRow(true)] : [vatRow(false)], total: withVoid ? 2 : 1, page: 1, limit: 50,
  };
};

const cellOf = (sheet: ReportSheet, column: RegExp) => {
  const index = sheet.columns.findIndex(c => column.test(c));
  return index < 0 ? null : [sheet.rows[0][index], sheet.totals?.[index]];
};

describe('voids of locked days in the reports', () => {
  it('stand on the sales page and in its sheet', () => {
    render(<><SalesSummary report={sales(voids)} money={money} /><SalesReportTable report={sales(voids)} money={money} onPage={() => {}} /></>);
    const note = screen.getByTestId('locked-void-note').textContent ?? '';
    expect(note).toContain('-1200');
    expect(note).toContain('مالیات -120');
    expect(screen.getAllByRole('columnheader', { name: LABEL })).toHaveLength(2);
    // the net VAT of the range is less by the VAT of the void
    expect(screen.getByText('مالیات خالص:', { exact: false }).textContent).toContain('-70');
    const sheet = salesReportSheet(sales(voids));
    expect(cellOf(sheet, /^ابطال سند ماه قفل‌شده/)).toEqual([-1200, -1200]);
    expect(cellOf(sheet, /^مقدار ابطال/)).toEqual([-4, -4]);
    expect(sheet.rows[0]).toHaveLength(sheet.columns.length);
  });

  it('stand on the purchase page and in its sheet', () => {
    render(<><PurchaseSummary report={purchases(voids)} money={money} /><PurchaseReportTable report={purchases(voids)} money={money} onPage={() => {}} /></>);
    expect(screen.getByTestId('locked-void-note').textContent).toContain('-1200');
    expect(screen.getAllByRole('columnheader', { name: LABEL })).toHaveLength(2);
    const sheet = purchaseReportSheet(purchases(voids));
    expect(cellOf(sheet, /^ابطال سند ماه قفل‌شده/)).toEqual([-1200, -1200]);
    expect(sheet.rows[0]).toHaveLength(sheet.columns.length);
  });

  it('stand in the VAT report as a row of their own beside the invoice', () => {
    render(<><VatDocumentSummary report={vat(true)} money={money} /><VatDocumentTable report={vat(true)} money={money} onList={() => {}} onPage={() => {}} /></>);
    expect(screen.getByTestId('locked-void-note').textContent).toContain('-120');
    expect(within(screen.getByTestId('vat-document-5')).getByText('فاکتور فروش')).toBeTruthy();
    expect(within(screen.getByTestId('vat-document-5-void')).getByText('ابطال فاکتور فروش')).toBeTruthy();
    const [rates, documents] = vatReportSheets(vat(true));
    expect(cellOf(rates, /^مالیات ابطال/)).toEqual([-120, -120]);
    expect(rates.rows[0]).toHaveLength(rates.columns.length);
    expect(documents.rows.map(r => r[0])).toEqual(['فاکتور فروش', 'ابطال فاکتور فروش']);
  });

  it('are told on the month that still counts the documents', () => {
    const later = { ...none, laterVoidedCount: 2 };
    const months = [<SalesSummary report={sales(later)} money={money} />, <PurchaseSummary report={purchases(later)} money={money} />];
    const ofVat = vat(false);
    const laterVat = { ...ofVat, totals: { ...ofVat.totals, laterVoidedCount: 2 } };
    months.push(<VatDocumentSummary report={laterVat} money={money} />);
    for (const sheet of [salesReportSheet(sales(later)), purchaseReportSheet(purchases(later)), vatReportSheets(laterVat)[0]]) {
      expect(sheet.meta.find(([label]) => label === 'ابطال بعدی')?.[1]).toContain('۲ سند');
    }
    for (const month of months) {
      render(month);
      const note = screen.getByTestId('locked-void-note').textContent ?? '';
      expect(note).toContain('۲ سند این بازه بعداً باطل شده است');
      expect(note).not.toContain('اثر آن');
      expect(screen.queryAllByRole('columnheader', { name: LABEL })).toHaveLength(0);
      cleanup();
    }
  });

  it('take no room where there is none', () => {
    render(<>
      <SalesSummary report={sales(none)} money={money} /><SalesReportTable report={sales(none)} money={money} onPage={() => {}} />
      <PurchaseSummary report={purchases(none)} money={money} /><PurchaseReportTable report={purchases(none)} money={money} onPage={() => {}} />
      <VatDocumentSummary report={vat(false)} money={money} />
    </>);
    expect(screen.queryByTestId('locked-void-note')).toBeNull();
    expect(screen.queryAllByText(LABEL)).toHaveLength(0);
    for (const sheet of [salesReportSheet(sales(none)), purchaseReportSheet(purchases(none)), ...vatReportSheets(vat(false))]) {
      expect(sheet.columns.filter(c => LABEL.test(c))).toEqual([]);
      expect(sheet.meta.map(([label]) => label)).not.toContain('ابطال بعدی');
    }
  });
});
