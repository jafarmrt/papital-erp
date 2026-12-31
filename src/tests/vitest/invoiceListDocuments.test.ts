import { describe, expect, it } from 'vitest';
import {
  INVOICE_TYPE_BADGES,
  addLineDiscount,
  addLineGross,
  addLineNet,
  addLineQuantity,
  detailsRemainingOf,
  detailsSettlementViewOf,
  detailsTitleOf,
  detailsTypeLabelOf,
  documentAmountOf,
  partyLabelOf,
  resolveInvoiceRowFigures,
  workflowTypeLabelOf,
  type InvoiceListDocument,
  type InvoiceListLine,
} from '../../lib/invoices/invoiceListDocuments';
import { documentSummaryKind } from '../../lib/documents/documentListSummary';

// Characterization (TD-080 part 3): expected values follow the expressions of the original InvoicesListPage.
const lines: InvoiceListLine[] = [
  { quantity: 2, unit_price: 100, discount: 5 },
  { quantity: '3', unit_price: '7', discount: null },
  { quantity: null, unit_price: 50, discount: 1 },
];

describe('invoice list line reducers', () => {
  it('sums net, gross, discount and quantity like the original reduce expressions', () => {
    expect(lines.reduce(addLineNet, 0)).toBe(2 * 100 - 5 + 3 * 7 - 0 + 0 - 1);
    expect(lines.reduce(addLineGross, 0)).toBe(200 + 21 + 0);
    expect(lines.reduce(addLineDiscount, 0)).toBe(6);
    expect(lines.reduce(addLineQuantity, 0)).toBe(5);
  });

  it('counts non-numeric input as 0 (v7.0.98: the details modal no longer shows NaN)', () => {
    const bad: InvoiceListLine[] = [{ quantity: 'abc', unit_price: 1 }];
    expect(bad.reduce(addLineNet, 0)).toBe(0);
    expect(documentAmountOf({ id: 1, items: bad })).toBe(0);
  });
});

describe('documentAmountOf', () => {
  it('prefers the server totalAmount, even 0', () => {
    expect(documentAmountOf({ id: 1, totalAmount: 1500, items: lines })).toBe(1500);
    expect(documentAmountOf({ id: 1, totalAmount: 0, items: lines })).toBe(0);
  });

  it('falls back to the net of the lines, or 0 without lines', () => {
    expect(documentAmountOf({ id: 1, items: lines })).toBe(215);
    expect(documentAmountOf({ id: 1 })).toBe(0);
    expect(documentAmountOf({ id: 1, items: [] })).toBe(0);
  });
});

describe('documentSummaryKind', () => {
  it('counts a proforma before its type, and neither a draft nor a stock document as a sale or a purchase', () => {
    const kind = (type: string, status: string) => documentSummaryKind({ type, status });
    expect([kind('invoice', 'final'), kind('receipt', 'final')]).toEqual(['sales', 'purchase']);
    expect([kind('invoice', 'proforma'), kind('receipt', 'proforma'), kind('proforma', 'final')]).toEqual(['proforma', 'proforma', 'proforma']);
    expect([kind('invoice', 'draft'), kind('receipt', 'draft'), kind('remittance', 'final'), kind('waste', 'draft'), kind('purchase', 'final')]).toEqual(Array(5).fill('other'));
  });
});

describe('resolveInvoiceRowFigures', () => {
  it('maps the type badge with the original precedence', () => {
    const kind = (doc: Partial<InvoiceListDocument>) => resolveInvoiceRowFigures({ id: 1, ...doc }).badgeKind;
    expect(kind({ type: 'receipt', status: 'proforma' })).toBe('receipt');
    expect(kind({ type: 'invoice', status: 'proforma' })).toBe('invoice');
    expect(kind({ type: 'remittance', status: 'proforma' })).toBe('proforma');
    expect(kind({ type: 'proforma' })).toBe('proforma');
    expect(kind({ type: 'remittance' })).toBe('remittance');
    expect(kind({ type: 'return' })).toBe('return');
    expect(kind({ type: 'waste' })).toBe('waste');
    expect(kind({ type: 'production' })).toBe('stock');
    expect(INVOICE_TYPE_BADGES.stock).toEqual({ label: 'سند انبار', bg: 'bg-slate-100 text-slate-800 border-slate-200' });
    expect(INVOICE_TYPE_BADGES.receipt.label).toBe('رسید ورود (خرید کالا)');
  });

  it('computes counts, quantity and settlement for a commercial document without server figures', () => {
    const f = resolveInvoiceRowFigures({ id: 1, type: 'invoice', status: 'final', items: lines, paidAmount: 15 });
    expect(f.itemsCount).toBe(3);
    expect(f.totalQty).toBe(5);
    expect(f.totalDocAmount).toBe(215);
    expect(f.isCommercial).toBe(true);
    expect(f.settlementStatus).toBe('unpaid');
    expect(f.remainingAmt).toBe(200);
  });

  it('uses the server figures when present and never goes below zero', () => {
    const f = resolveInvoiceRowFigures({ id: 1, type: 'receipt', itemsCount: 0, totalQuantity: '12', totalAmount: 100, paidAmount: 150, settlementStatus: 'fully_paid' });
    expect(f.itemsCount).toBe(0);
    expect(f.totalQty).toBe('12');
    expect(f.settlementStatus).toBe('fully_paid');
    expect(f.remainingAmt).toBe(0);
    expect(resolveInvoiceRowFigures({ id: 1, type: 'invoice', totalAmount: 100, remainingAmount: 40 }).remainingAmt).toBe(40);
  });

  it('marks non-commercial and zero-amount documents as "none"', () => {
    expect(resolveInvoiceRowFigures({ id: 1, type: 'remittance', totalAmount: 100 }).settlementStatus).toBe('none');
    const zero = resolveInvoiceRowFigures({ id: 1, type: 'invoice', totalAmount: 0 });
    expect(zero.isCommercial).toBe(false);
    expect(zero.settlementStatus).toBe('none');
    expect(resolveInvoiceRowFigures({ id: 1 }).totalQty).toBe(0);
  });
});

describe('labels', () => {
  it('labels the party by document type', () => {
    const party = (doc: InvoiceListDocument) => partyLabelOf(doc, resolveInvoiceRowFigures(doc));
    expect(party({ id: 1, type: 'receipt', buyer_name: 'الف' })).toBe('تامین‌کننده: الف');
    expect(party({ id: 1, type: 'invoice', buyer_name: 'ب' })).toBe('مشتری: ب');
    expect(party({ id: 1, type: 'remittance', status: 'proforma', buyer_name: 'ج' })).toBe('مشتری: ج');
    expect(party({ id: 1, type: 'return', buyer_name: 'د' })).toBe('د');
  });

  it('maps the details and workflow type labels', () => {
    expect(detailsTitleOf('receipt')).toBe('رسید ورود و فاکتور خرید');
    expect(detailsTitleOf('invoice')).toBe('صورتحساب فروش کالا');
    expect(detailsTitleOf('waste')).toBe('جزئیات سند انبارداری');
    expect(detailsTitleOf('remittance', 'proforma')).toBe('پیش‌فاکتور فروش');
    expect(detailsTitleOf('invoice', 'proforma')).toBe('پیش‌فاکتور فروش');
    expect(detailsTitleOf('invoice', 'final')).toBe('صورتحساب فروش کالا');
    expect(detailsTitleOf('receipt', 'proforma')).toBe('پیش‌فاکتور خرید');
    expect(detailsTypeLabelOf('receipt')).toBe('رسید ورود (خرید کالا)');
    expect(detailsTypeLabelOf('invoice')).toBe('فاکتور فروش');
    expect(detailsTypeLabelOf('waste')).toBe('حواله ضایعات');
    expect(workflowTypeLabelOf('invoice')).toBe('فاکتور فروش');
    expect(workflowTypeLabelOf('receipt')).toBe('رسید ورود');
    expect(workflowTypeLabelOf(undefined)).toBeUndefined();
  });

  it('maps the details settlement status and remaining amount', () => {
    expect(detailsSettlementViewOf('fully_paid')).toEqual({ label: 'تسویه کامل', iconClass: 'bg-emerald-100 text-emerald-700', badgeClass: 'bg-emerald-100 text-emerald-800' });
    expect(detailsSettlementViewOf('partially_paid').label).toBe('تسویه ناقص');
    expect(detailsSettlementViewOf(undefined)).toEqual({ label: 'تسویه نشده', iconClass: 'bg-rose-100 text-rose-700', badgeClass: 'bg-rose-100 text-rose-800' });
    expect(detailsRemainingOf({ id: 1, remainingAmount: 7, totalAmount: 100 })).toBe(7);
    expect(detailsRemainingOf({ id: 1, totalAmount: 100, paidAmount: 30 })).toBe(70);
    expect(detailsRemainingOf({ id: 1, totalAmount: 100, paidAmount: 130 })).toBe(0);
    expect(detailsRemainingOf({ id: 1 })).toBe(0);
  });
});
