import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryWrapper, renderWithQuery } from './helpers/queryWrapper';

/**
 * v12 (full review fixes, package 11): the payment due day («مهلت پرداخت») of a sales or purchase document on its forms, in the
 * details window of a recorded one, in the list of the documents and on the print.
 */
const fetchJson = vi.fn();
let permissions: string[] = [];
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { toast: t, default: t };
});
vi.mock('../../contexts/AuthContext', () => ({
  useHasPermission: (key: string) => permissions.includes(key),
  useHasAnyPermission: (keys: readonly string[]) => keys.some(key => permissions.includes(key)),
}));
vi.mock('../../components/workflow/WorkflowStepperWidget', () => ({ WorkflowStepperWidget: () => null }));

import { toast } from 'react-hot-toast';
import InvoicePrintView from '../../components/InvoicePrintView';
import { InvoiceDetailsDueDay } from '../../components/invoices/list/InvoiceDetailsDueDay';
import { InvoiceDetailsModal } from '../../components/invoices/list/InvoiceDetailsModal';
import { InvoiceListKpiCards } from '../../components/invoices/list/InvoiceListKpiCards';
import { InvoiceListRow } from '../../components/invoices/list/InvoiceListRow';
import { AGING_PAST_DUE_LABEL } from '../../lib/reports/agingReport';
import { useStockDocumentSubmit } from '../../hooks/documents/useStockDocumentSubmit';
import type { StockDocumentForm } from '../../hooks/documents/useStockDocumentForm';
import type { StockDocumentReferenceData } from '../../hooks/documents/useStockDocumentReferenceData';
import type { InvoiceListActions } from '../../hooks/invoices/useInvoiceListActions';
import { useDocumentsQuery } from '../../hooks/queries/useDocumentQueries';
import { invoiceFormFromDocument, type InvoiceDocumentDetails } from '../../lib/invoices/invoiceForm';
import { PURCHASE_CORRECTION_PERMISSION } from '../../lib/documents/purchaseCorrection';
import { computeInvoiceListSummary, invoiceListTypeFilter, OVERDUE_FILTER, SALES_PROFORMA_FILTER, type InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { daysBetween, dueDateError, isOverdue, OVERDUE_LABEL, takesDueDate } from '../../lib/transactions/documentDueDate';
import { toPersianDigits } from '../../utils';
import type { Item, User } from '../../types';
import { READ_OK } from './helpers/readStates';

/** what the spinner beside the number of the document says (full review, package 9) */
const READING_DETAILS = 'در حال خواندن جزئیات کامل سند';

/** what the test types and reads */
const CONFLICT_TEXT = 'سند تغییر کرده است';
const EARLY_TEXT = 'مهلت پرداخت نمی‌تواند پیش از تاریخ خود سند باشد.';
const UNREADABLE_TEXT = 'مهلت پرداخت را کامل و به شکل ۱۴۰۵/۱۱/۰۵ بنویسید یا از تقویم انتخاب کنید.';
const TODAY = '2026-12-23';

interface Init { method?: string; body?: string }
const invoice: InvoiceListDocument = {
  id: 9, version: 3, type: 'invoice', status: 'final', ref_number: '1001', date: '2026-11-22', currency: 'IRR', buyer_name: 'گالری',
  payableAmount: 2_000, remainingAmount: 1_500, settlementStatus: 'partially_paid', dueDate: null, projectId: null, projectCode: null, projectTitle: null,
};
const sentTo = (url: string, method = 'PUT') => fetchJson.mock.calls.filter(([u, i]) => u === url && (i as Init | undefined)?.method === method).map(([, i]) => JSON.parse(String((i as Init).body)) as Record<string, unknown>);

beforeEach(() => {
  permissions = ['documents.view', 'documents.edit'];
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T09:00:00Z`) });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); fetchJson.mockReset(); });

describe('the rules of the payment due day', () => {
  it('belongs to sales and purchase documents, is optional and never before the day of the document', () => {
    expect(['invoice', 'proforma', 'receipt', 'purchase', 'return', 'remittance', 'production_receipt', undefined].map(takesDueDate)).toEqual([true, true, true, true, false, false, false, false]);
    expect([dueDateError('', TODAY), dueDateError(TODAY, `${TODAY} 10:00:00`), dueDateError('2026-12-24', TODAY)]).toEqual([null, null, null]);
    expect(dueDateError('2026-12-22', TODAY)).toBe(EARLY_TEXT);
    for (const text of ['1405/11', '14051105', '2027-1-1', '2027-02-30', '2027-13-45', '1405-12-30']) expect([text, dueDateError(text, TODAY)]).toEqual([text, UNREADABLE_TEXT]);
    expect(dueDateError('1405/11', null)).toBe(UNREADABLE_TEXT);
    expect([daysBetween('2026-12-20', TODAY), daysBetween(TODAY, '2027-01-01')]).toEqual([3, 9]);
  });

  it('makes only a final, partly unpaid document overdue, from the day after', () => {
    const due = (change: Partial<InvoiceListDocument>) => isOverdue({ ...invoice, dueDate: '2026-12-22', ...change }, TODAY);
    expect([due({}), due({ type: 'receipt' }), due({ type: 'purchase' })]).toEqual([true, true, true]);
    expect([due({ dueDate: TODAY }), due({ dueDate: null }), due({ status: 'proforma' }), due({ status: 'draft' }), due({ type: 'return' }), due({ remainingAmount: 0.01 }), due({ remainingAmount: undefined })])
      .toEqual([false, false, false, false, false, false, false]);
  });
});

describe('the list of documents', () => {
  const late = { ...invoice, dueDate: '2026-12-20' };

  it('says until when a document is to be paid, and since how many days it is overdue', () => {
    const show = (doc: InvoiceListDocument) => {
      cleanup();
      renderWithQuery(<table><tbody><InvoiceListRow doc={doc} actions={{ access: {} } as InvoiceListActions} /></tbody></table>);
      return screen.getByRole('row').textContent ?? '';
    };
    expect(show(late)).toMatch(/مهلت پرداخت: ۱۴۰۵\/۰۹\/۲۹.*سررسید گذشته \(۳ روز\)/);
    const inTime = show({ ...invoice, dueDate: '2027-01-01' });
    expect(inTime).toContain('مهلت پرداخت: ۱۴۰۵/۱۰/۱۱');
    expect(inTime).not.toContain('سررسید گذشته');
    expect(show(invoice)).not.toContain('مهلت پرداخت');
  });

  it('sums what is overdue of the sales and the purchases of the page on their cards', () => {
    const docs: InvoiceListDocument[] = [
      late, { ...late, id: 10, remainingAmount: 500 }, { ...late, id: 11, currency: 'USD', remainingAmount: 0.5 }, { ...invoice, id: 12, dueDate: '2027-01-01' },
      { ...late, id: 13, type: 'receipt', remainingAmount: 700 }, { ...late, id: 14, status: 'proforma' },
      // the old kind of purchase is in no total of the card
      { ...late, id: 15, type: 'purchase', remainingAmount: 90 },
    ];
    const summary = computeInvoiceListSummary(docs, TODAY);
    expect([summary.overdueSales, summary.overduePurchases]).toEqual([{ IRR: 2_000, USD: 0.5 }, { IRR: 700 }]);
    render(<InvoiceListKpiCards read={READ_OK} summaryMetrics={summary} />);
    expect(screen.getAllByText(/^سررسید گذشته:/).map(line => line.textContent?.replace(/[^۰-۹٫]/g, ''))).toEqual(['۲۰۰۰', '۰٫۵', '۷۰۰'].map(text => expect.stringContaining(text)));
  });

  it('asks the server for the overdue ones, whatever their type', async () => {
    expect(invoiceListTypeFilter('all', OVERDUE_FILTER)).toEqual({ type: 'all', status: 'all', overdue: true });
    expect(invoiceListTypeFilter('receipt', OVERDUE_FILTER)).toEqual({ type: 'receipt', status: 'all', overdue: true });
    expect(invoiceListTypeFilter(SALES_PROFORMA_FILTER, OVERDUE_FILTER)).toEqual({ type: 'all', types: 'invoice,proforma', status: 'proforma' });
    fetchJson.mockResolvedValue({ data: [], total: 0 });
    renderHook(() => useDocumentsQuery({ ...invoiceListTypeFilter('invoice', OVERDUE_FILTER), page: 1 }), { wrapper: QueryWrapper });
    await waitFor(() => expect(fetchJson.mock.calls[0]?.[0]).toBe('/documents?type=invoice&overdue=true&page=1'));
  });
});

function DetailsHost({ doc }: { doc: InvoiceListDocument }) {
  const [shown, setShown] = useState(doc);
  return <InvoiceDetailsDueDay doc={shown} onChanged={change => setShown(current => ({ ...current, ...change }))} onSavingChange={() => undefined} locked={false} onEditingChange={() => undefined} />;
}
const typeDay = (jalali: string) => {
  const field = screen.getByLabelText('مهلت پرداخت:');
  fireEvent.change(field, { target: { value: jalali } });
  fireEvent.keyDown(field, { key: 'Tab' });
};
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('the due day of a recorded document', () => {
  it('is set, moved and taken off over the version it shows, and goes on from the answer', async () => {
    let version = 3;
    fetchJson.mockImplementation((_url: string, init?: Init) => Promise.resolve({ success: true, dueDate: JSON.parse(String(init?.body)).dueDate, version: ++version }));
    renderWithQuery(<DetailsHost doc={invoice} />);
    expect(screen.getByText('ندارد')).toBeTruthy();
    fireEvent.click(button('ثبت مهلت پرداخت'));
    expect(button('ذخیره').disabled).toBe(true);
    typeDay('1405/10/11');
    fireEvent.click(button('ذخیره'));
    await waitFor(() => expect(screen.getByText('۱۴۰۵/۱۰/۱۱')).toBeTruthy());
    expect(toast.success).toHaveBeenLastCalledWith('مهلت پرداخت ثبت شد.');
    fireEvent.click(button('تغییر مهلت پرداخت'));
    fireEvent.click(button('پاک کردن مهلت پرداخت'));
    fireEvent.click(button('ذخیره'));
    await waitFor(() => expect(screen.getByText('ندارد')).toBeTruthy());
    expect(toast.success).toHaveBeenLastCalledWith('مهلت پرداخت برداشته شد.');
    expect(sentTo('/documents/9/due-date')).toEqual([{ dueDate: '2027-01-01', version: 3 }, { dueDate: null, version: 4 }]);
  });

  it('can not be before the day of the document', () => {
    renderWithQuery(<DetailsHost doc={invoice} />);
    fireEvent.click(button('ثبت مهلت پرداخت'));
    typeDay('1405/08/30');
    expect(screen.getByRole('alert').textContent).toBe(EARLY_TEXT);
    expect(button('ذخیره').disabled).toBe(true);
    // an invoice of an older proforma may be due before its own day; that day stays, and may be taken off
    cleanup();
    renderWithQuery(<DetailsHost doc={{ ...invoice, dueDate: '2026-11-01' }} />);
    fireEvent.click(button('تغییر مهلت پرداخت'));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(button('پاک کردن مهلت پرداخت'));
    expect(button('ذخیره').disabled).toBe(false);
  });

  it('keeps the day it has while the typed one is no day, and says how to write it', async () => {
    renderWithQuery(<DetailsHost doc={{ ...invoice, dueDate: '2027-01-01' }} />);
    fireEvent.click(button('تغییر مهلت پرداخت'));
    // a part of a day, a day without its marks, another order, and days the calendar does not have (1405 has no 30 Esfand)
    for (const typed of ['1405/11', '14051105', '05/11/1405', '1405/13/45', '1405/12/30', '۱۴۰۵/۱۱/']) {
      typeDay(typed);
      expect([typed, screen.getByRole('alert').textContent]).toEqual([typed, `«${toPersianDigits(typed)}» خوانده نشد. ${UNREADABLE_TEXT}`]);
      fireEvent.click(button('ذخیره'));
      expect(fetchJson).not.toHaveBeenCalled();
      expect(screen.getByLabelText<HTMLInputElement>('مهلت پرداخت:').value).not.toBe('');
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    }
    // the mouse goes from the open calendar straight to the button: the press is answered by the same message
    typeDay('1405/11/05');
    const open = screen.getByLabelText('مهلت پرداخت:');
    fireEvent.focus(open);
    fireEvent.click(open);
    fireEvent.change(open, { target: { value: '1405/1' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(button('ذخیره'));
    expect(screen.getByRole('alert').textContent).toContain('«۱۴۰۵/۱» خوانده نشد');
    expect(fetchJson).not.toHaveBeenCalled();
    typeDay('۱۴۰۵/۱۱/۵');
    expect([screen.queryByRole('alert'), button('ذخیره').disabled]).toEqual([null, false]);
    // an emptied field and the button take the day off; the button empties a text that is no day too
    typeDay('');
    expect([screen.queryByRole('alert'), button('ذخیره').disabled]).toEqual([null, false]);
    typeDay('1405/11');
    button('پاک کردن مهلت پرداخت').focus();
    fireEvent.click(button('پاک کردن مهلت پرداخت'));
    const field = screen.getByLabelText<HTMLInputElement>('مهلت پرداخت:');
    expect([field.value, screen.queryByRole('alert'), button('ذخیره').disabled]).toEqual(['', null, false]);
    expect(document.activeElement?.contains(field)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    fetchJson.mockResolvedValue({ success: true, dueDate: null, version: 4 });
    fireEvent.click(button('ذخیره'));
    await waitFor(() => expect(sentTo('/documents/9/due-date')).toEqual([{ dueDate: null, version: 3 }]));
    await waitFor(() => expect(screen.getByText('ندارد')).toBeTruthy());
  });

  it('shows the day a colleague chose meanwhile before another choice', async () => {
    fetchJson.mockImplementation((_url: string, init?: Init) => (init?.method === 'PUT'
      ? Promise.reject(Object.assign(new Error(CONFLICT_TEXT), { code: 'OCC_CONFLICT' }))
      : Promise.resolve({ ...invoice, dueDate: '2027-01-02', version: 7 })));
    renderWithQuery(<DetailsHost doc={invoice} />);
    fireEvent.click(button('ثبت مهلت پرداخت'));
    typeDay('1405/10/11');
    fireEvent.click(button('ذخیره'));
    await waitFor(() => expect(screen.getByText('۱۴۰۵/۱۰/۱۲')).toBeTruthy());
    expect(toast.error).toHaveBeenCalledWith(CONFLICT_TEXT);
    expect(screen.queryByRole('button', { name: 'ذخیره' })).toBeNull();
  });

  it('stays open with what was typed when it could not be saved', async () => {
    fetchJson.mockRejectedValue(new Error('offline'));
    renderWithQuery(<DetailsHost doc={invoice} />);
    fireEvent.click(button('ثبت مهلت پرداخت'));
    typeDay('1405/10/11');
    fireEvent.click(button('ذخیره'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('offline'));
    expect(button('ذخیره').disabled).toBe(false);
  });

  it('is changed one row at a time in the window, as each change gives the document a new version', () => {
    fetchJson.mockResolvedValue({ data: [] });
    renderWithQuery(<InvoiceDetailsModal selectedDocDetails={invoice} setSelectedDocDetails={() => undefined} setSettlementDoc={() => undefined}
      printFromDetails={() => undefined} loadData={() => undefined} reload={() => undefined} canSettle={false} />);
    fireEvent.click(button('ثبت مهلت پرداخت'));
    expect(button('انتخاب پروژه').disabled).toBe(true);
    fireEvent.click(button('انصراف'));
    fireEvent.click(button('انتخاب پروژه'));
    expect(button('ثبت مهلت پرداخت').disabled).toBe(true);
  });

  it('waits for the choice before the price of a purchase is corrected or a cost of it is recorded, which gives the document a new version too', () => {
    permissions = ['documents.edit', PURCHASE_CORRECTION_PERMISSION];
    fetchJson.mockResolvedValue({ data: [] });
    renderWithQuery(<InvoiceDetailsModal selectedDocDetails={{ ...invoice, type: 'receipt' }} setSelectedDocDetails={() => undefined} setSettlementDoc={() => undefined}
      printFromDetails={() => undefined} loadData={() => undefined} reload={() => undefined} canSettle={false} />);
    fireEvent.click(button('کارهای بیشتر این خرید'));
    const waiting = () => ['اصلاح بهای خرید', 'هزینه‌های خرید'].map(name => button(name).disabled);
    expect(waiting()).toEqual([false, false]);
    fireEvent.click(button('ثبت مهلت پرداخت'));
    expect(waiting()).toEqual([true, true]);
    fireEvent.click(button('انصراف'));
    expect(waiting()).toEqual([false, false]);
  });

  it('waits for the whole document, which would else take the place of what was just saved', () => {
    fetchJson.mockResolvedValue({ data: [] });
    const open = (loading: boolean) => (
      <InvoiceDetailsModal selectedDocDetails={invoice} loading={loading} setSelectedDocDetails={() => undefined} setSettlementDoc={() => undefined}
        printFromDetails={() => undefined} loadData={() => undefined} reload={() => undefined} canSettle={false} />
    );
    const { rerender } = renderWithQuery(open(true));
    expect([button('ثبت مهلت پرداخت').disabled, button('انتخاب پروژه').disabled]).toEqual([true, true]);
    expect(screen.getByRole('status', { name: READING_DETAILS })).toBeTruthy();
    rerender(open(false));
    expect(screen.queryByRole('status', { name: READING_DETAILS })).toBeNull();
    expect([button('ثبت مهلت پرداخت').disabled, button('انتخاب پروژه').disabled]).toEqual([false, false]);
  });

  it('is only read without the key to edit, and is on no other document', () => {
    permissions = ['documents.view'];
    renderWithQuery(<DetailsHost doc={{ ...invoice, dueDate: '2026-12-20' }} />);
    expect(screen.getByText('سررسید گذشته (۳ روز)')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    renderWithQuery(<DetailsHost doc={invoice} />);
    expect(screen.queryByText('مهلت پرداخت:')).toBeNull();
    cleanup();
    permissions = ['documents.edit'];
    renderWithQuery(<DetailsHost doc={{ ...invoice, type: 'return' }} />);
    expect(screen.queryByText('مهلت پرداخت:')).toBeNull();
  });
});

describe('the forms and the print', () => {
  it('fills the invoice form from the document, empty for one without it', () => {
    const doc = { id: 5, type: 'invoice', status: 'proforma', items: [], dueDate: '2027-01-01' } as unknown as InvoiceDocumentDetails;
    expect([invoiceFormFromDocument(doc, undefined).dueDate, invoiceFormFromDocument({ ...doc, dueDate: null }, undefined).dueDate]).toEqual(['2027-01-01', '']);
  });

  const receiptForm = (over: Partial<StockDocumentForm>) => ({
    actionType: 'in', docType: 'receipt', refNumber: 'R-10', suggestedRef: 'R-10', date: '1405/10/01', location: 'WH1', buyerName: 'تأمین', currency: 'IRR', exchangeRate: 0,
    returnInvoiceId: null, returnVatPercent: '', notes: '', selectedProjectId: '', selectedProjectObj: null, attachments: [], dueDate: '2027-01-01',
    docItems: [{ item: { id: 4, type: 'raw_material', name: 'سنگ', code: 'RM-4', unit: 'عدد' } as unknown as Item, quantity: 2, unitPrice: 900 }],
    ...Object.fromEntries(['setIsSaving', 'setDocItems', 'fetchNextRef', 'changeReturnInvoiceRef', 'setBuyerName', 'setReceiverPersonnelId', 'setSelectedSupplierObj', 'setNotes', 'setUnitPrice',
      'setQuantity', 'setSelectedProjectId', 'setSelectedProjectObj', 'setAttachments', 'setCurrency', 'setExchangeRate', 'setReturnVatPercent', 'setDueDate'].map(name => [name, vi.fn()])),
    ...over,
  }) as unknown as StockDocumentForm;
  const submit = async (form: StockDocumentForm) => {
    const { result } = renderHook(() => useStockDocumentSubmit(form, { warehouses: [{ id: 1, name: 'انبار', code: 'WH1', is_active: 1 }] } as unknown as StockDocumentReferenceData, { id: 1, username: 'a', full_name: 'a', role: 'admin' } as User), { wrapper: QueryWrapper });
    await act(async () => { await result.current.handleSubmit({ preventDefault: () => undefined } as unknown as React.FormEvent); });
  };

  it('sends the due day of a purchase receipt, refuses one before the receipt and leaves it out of other documents', async () => {
    fetchJson.mockResolvedValue({ success: true, docId: 12 });
    await submit(receiptForm({}));
    expect(sentTo('/documents', 'POST').map(body => body.dueDate)).toEqual(['2027-01-01']);
    fetchJson.mockClear();
    await submit(receiptForm({ dueDate: '2026-12-21' }));
    expect(sentTo('/documents', 'POST')).toEqual([]);
    expect(toast.error).toHaveBeenCalledWith(EARLY_TEXT);
    await submit(receiptForm({ dueDate: '1405/11' }));
    expect(sentTo('/documents', 'POST')).toEqual([]);
    expect(toast.error).toHaveBeenLastCalledWith(UNREADABLE_TEXT);
    await submit(receiptForm({ docType: 'production_receipt', dueDate: '2026-12-21' }));
    expect(sentTo('/documents', 'POST').map(body => 'dueDate' in body)).toEqual([false]);
  });

  it('is named with the same words in the document list and the aging report', () => {
    expect(AGING_PAST_DUE_LABEL).toBe(OVERDUE_LABEL);
  });

  it('is on the print of a document that has one', () => {
    fetchJson.mockResolvedValue([]);
    renderWithQuery(<InvoicePrintView printedDoc={{ ...invoice, items: [], dueDate: '2027-01-01' }} />);
    expect(screen.getByText('مهلت پرداخت:').parentElement?.textContent).toBe('مهلت پرداخت:۱۴۰۵/۱۰/۱۱');
    cleanup();
    renderWithQuery(<InvoicePrintView printedDoc={{ ...invoice, items: [] }} />);
    expect(screen.queryByText('مهلت پرداخت:')).toBeNull();
  });
});
