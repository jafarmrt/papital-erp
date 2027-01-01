import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, screen } from '@testing-library/react';
import { QueryWrapper, renderWithQuery } from './helpers/queryWrapper';

/** v12: a document whose amounts the server did not send (`amountsHidden`) says so on every screen and is never read as zero */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
/** null holds every key */
let held: string[] | null = null;
vi.mock('../../contexts/AuthContext', () => ({
  useHasPermission: (key: string) => held?.includes(key) ?? true, useHasAnyPermission: (keys: readonly string[]) => (held === null ? true : keys.some(key => held?.includes(key))),
}));
vi.mock('../../components/workflow/WorkflowStepperWidget', () => ({ WorkflowStepperWidget: () => null }));

import { DocumentDetailsPreview, type ApprovalDocumentDetails } from '../../components/approval/DocumentDetailsPreview';
import InvoicePrintView from '../../components/InvoicePrintView';
import { InvoiceDetailsModal } from '../../components/invoices/list/InvoiceDetailsModal';
import { InvoiceListFilters } from '../../components/invoices/list/InvoiceListFilters';
import { InvoiceListKpiCards } from '../../components/invoices/list/InvoiceListKpiCards';
import { InvoiceListRow } from '../../components/invoices/list/InvoiceListRow';
import { SupplierReturnModal } from '../../components/invoices/supplierReturn/SupplierReturnModal';
import type { InvoiceListActions } from '../../hooks/invoices/useInvoiceListActions';
import type { InvoiceListQueryState } from '../../hooks/invoices/useInvoiceListQuery';
import { useApprovalTaskEntity } from '../../hooks/useApprovalTaskEntity';
import { HIDDEN_AMOUNTS_TEXT, SALES_AMOUNT_DOCUMENT_TYPES, showsCost, withoutAmounts } from '../../lib/transactions/documentAmounts';
import { sheetWithoutAmounts, type PurchaseReturnSheet } from '../../lib/documents/purchaseReturn';
import { DOCUMENT_TYPE_TITLES } from '../../lib/documents/documentTypeTitles';
import { computeInvoiceListSummary, OVERDUE_FILTER, type InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { formatPersianPrice } from '../../utils';
import { READ_OK } from './helpers/readStates';

const receipt: InvoiceListDocument = {
  id: 31, version: 1, type: 'receipt', status: 'final', ref_number: '845', date: '2026-12-20', currency: 'IRR', buyer_name: 'پخش نخ', dueDate: null,
  items: [{ id: 1, item_id: 7, code: 'R-7', name: 'نخ', unit: 'متر', quantity: 7, unit_price: 48_619, discount: 0 }],
  itemsCount: 1, totalQuantity: 7, totalAmount: 340_333, vatAmount: 0, payableAmount: 340_333, paidAmount: 0, remainingAmount: 340_333, settlementStatus: 'unpaid',
};
const invoice: InvoiceListDocument = { ...receipt, id: 32, type: 'invoice', payableAmount: 500_000, remainingAmount: 0, settlementStatus: 'fully_paid' };
const unseen = withoutAmounts(receipt) as InvoiceListDocument;
const row = (doc: InvoiceListDocument) => {
  cleanup();
  renderWithQuery(<table><tbody><InvoiceListRow doc={doc} actions={{ access: { settle: true } } as InvoiceListActions} /></tbody></table>);
  return screen.getByRole('row').textContent ?? '';
};
const text = () => document.body.textContent ?? '';

beforeEach(() => { fetchJson.mockResolvedValue({ data: [], signatures: [] }); });
afterEach(() => { cleanup(); fetchJson.mockReset(); held = null; });

describe('a document read without its amounts', () => {
  it('is every type but the sales ones, an unknown one too, and keeps the rest of the record', () => {
    const types = [...Object.keys(DOCUMENT_TYPE_TITLES), 'something_new', undefined];
    expect(types.filter(type => !showsCost(type)).sort()).toEqual([...SALES_AMOUNT_DOCUMENT_TYPES].sort());
    expect(JSON.stringify(unseen)).not.toMatch(/48619|340333|unpaid/);
    expect(unseen).toMatchObject({ id: 31, buyer_name: 'پخش نخ', totalQuantity: 7, amountsHidden: true, items: [{ name: 'نخ', quantity: 7, unit_price: null }] });
  });

  it('shows a dash in the list, no payment state and no way to settle it', () => {
    expect(row(receipt)).toMatch(/تسویه نشده.*تسویه سریع/);
    expect(row(unseen)).not.toMatch(/تسویه|مانده|ریال/);
    expect(screen.getByTitle(HIDDEN_AMOUNTS_TEXT).textContent).toBe('—');
  });

  it('is left out of the total of its card, which says so', () => {
    const card = (docs: InvoiceListDocument[]) => {
      cleanup();
      renderWithQuery(<InvoiceListKpiCards summaryMetrics={computeInvoiceListSummary(docs)} read={READ_OK} />);
      return screen.getByText('ورودی انبار / خرید کالا و مواد').parentElement?.textContent ?? '';
    };
    expect(card([unseen, invoice])).toMatch(/—.*۱ رسید خرید ثبت‌شده.*مبلغ ۱ سند نشان داده نمی‌شود/);
    expect(card([receipt])).not.toContain('نشان داده نمی‌شود');
    const summary = computeInvoiceListSummary([unseen, { ...unseen, id: 33, status: 'proforma' }, invoice]);
    expect(summary).toMatchObject({ purchaseTotals: {}, purchasesHidden: 1, proformaTotals: {}, proformasHidden: 1, salesTotals: { IRR: 500_000 } });
  });

  it('opens with its goods and quantities, and one sentence in place of the amounts', () => {
    const open = (doc: InvoiceListDocument) => {
      cleanup();
      renderWithQuery(<InvoiceDetailsModal selectedDocDetails={doc} setSelectedDocDetails={() => undefined} setSettlementDoc={() => undefined}
        printFromDetails={() => undefined} loadData={() => undefined} reload={() => undefined} canSettle />);
      return screen.getAllByRole('columnheader').map(cell => cell.textContent);
    };
    expect(open(receipt)).toHaveLength(8);
    expect(text()).toContain('وضعیت تسویه مالی');
    expect(open(unseen)).toEqual(['ردیف', 'کد کالا', 'شرح کالا و مشخصات', 'تعداد', 'واحد']);
    expect(text()).toContain(HIDDEN_AMOUNTS_TEXT);
    expect(text()).not.toMatch(/وضعیت تسویه مالی|جمع کل ارزش/);
    expect(screen.getByText('نخ')).toBeTruthy();
  });

  it('is printed without any column or total of money', () => {
    const { unmount } = renderWithQuery(<InvoicePrintView printedDoc={receipt} />);
    expect(text()).toMatch(/مبلغ واحد/);
    unmount();
    renderWithQuery(<InvoicePrintView printedDoc={unseen} />);
    expect(text()).toContain('نخ');
    expect(text()).not.toMatch(/مبلغ|تخفیف|قابل پرداخت|ریال/);
  });

  it('has a dash and the reason for its amount in the approval window', () => {
    renderWithQuery(<DocumentDetailsPreview docDetails={unseen as unknown as ApprovalDocumentDetails} isLoadingDoc={false} />);
    expect(screen.getByText('مبلغ قابل پرداخت:').parentElement?.textContent).toBe('مبلغ قابل پرداخت:—');
    expect(screen.getByText(HIDDEN_AMOUNTS_TEXT)).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: /قیمت واحد|مبلغ کل سطر/ })).toBeNull();
  });

  it('keeps the mark of its inbox card until the document itself is read', () => {
    fetchJson.mockReturnValue(new Promise(() => undefined));
    const task = { id: 1, entityType: 'document', entityId: 31, refNumber: '845', buyerName: 'پخش نخ', amount: null, amountsHidden: true };
    const { result } = renderHook(() => useApprovalTaskEntity(task), { wrapper: QueryWrapper });
    expect(result.current.docDetails).toMatchObject({ ref_number: '845', amountsHidden: true });
  });

  it('is said to be missing from the overdue filter, to whoever does not see its amounts only', () => {
    const said = (keys: string[], filterStatus: string, filterType = 'all') => {
      cleanup();
      held = keys;
      const query = { search: '', filterType, filterStatus, startDate: '', endDate: '', hasActiveFilters: true } as unknown as InvoiceListQueryState;
      renderWithQuery(<InvoiceListFilters query={query} />);
      return /خریدهای سررسید گذشته در این فهرست نیست/.test(text());
    };
    expect([said(['documents.view'], OVERDUE_FILTER), said(['documents.view'], 'all'), said(['documents.view', 'products.view'], OVERDUE_FILTER)]).toEqual([true, false, false]);
    expect(['receipt', 'invoice', 'proforma', 'waste'].map(type => said(['documents.view'], OVERDUE_FILTER, type))).toEqual([true, false, false, false]);
  });

  it('can still go back to its supplier, with the quantities only', async () => {
    const sheet: PurchaseReturnSheet = {
      documentId: 31, refNumber: '845', date: '2026-12-20', partyName: 'پخش نخ', currency: 'IRR', exchangeRate: 1, hasSupplier: true, payable: 340_333, unpriced: [],
      goods: [{ itemId: 7, itemCode: 'R-7', itemName: 'نخ', unit: 'متر', received: 7, returned: 1, unitPrice: 48_619, places: [{ code: 'main', name: 'انبار اصلی', quantity: 6 }] }],
      returns: [{ id: 40, refNumber: '3', date: '2026-12-21', amount: 48_619 }],
    };
    const open = async (answer: PurchaseReturnSheet) => {
      cleanup();
      fetchJson.mockResolvedValue(answer);
      renderWithQuery(<SupplierReturnModal document={receipt} onClose={() => undefined} onRecorded={() => undefined} />);
      await screen.findByRole('button', { name: 'ثبت برگشت' });
      return text();
    };
    expect(await open(sheet)).toContain(formatPersianPrice(48_619));
    const shown = await open(sheetWithoutAmounts(sheet));
    expect(shown).toContain(HIDDEN_AMOUNTS_TEXT);
    expect(shown).toMatch(/۷ متر، ۱ متر قبلاً برگشته/);
    expect(shown).not.toMatch(/ریال|هر واحد/);
  });
});
