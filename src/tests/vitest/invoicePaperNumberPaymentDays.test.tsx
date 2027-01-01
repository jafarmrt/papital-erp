import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import CreateInvoicePage from '../../pages/CreateInvoicePage';
import InvoicePrintView from '../../components/InvoicePrintView';
import { InvoiceSettlementModal } from '../../components/invoices/InvoiceSettlementModal';
import { PAYMENT_METHOD_LABELS } from '../../lib/treasury/treasuryExport';
import { INVOICE_BUYER_TEXT } from '../../components/invoices/create/InvoiceBuyerFields';
import { INVOICE_SUBMIT_TEXT } from '../../components/invoices/create/InvoiceSubmitBar';
import { InvoiceDetailsPaperNumber } from '../../components/invoices/list/InvoiceDetailsPaperNumber';
import { InvoiceListRow } from '../../components/invoices/list/InvoiceListRow';
import { savedDueDay } from '../../hooks/invoices/useInvoiceDueDay';
import type { InvoiceListActions } from '../../hooks/invoices/useInvoiceListActions';
import { planPartySheet, readPartySheet } from '../../lib/customers/partyExcelRows';
import type { PlannedParty } from '../../lib/customers/partyImportPlan';
import { PAYMENT_DAYS_ERROR, PAYMENT_DAYS_LABEL, readPaymentDays } from '../../lib/customers/paymentDays';
import { cleanPaperNumber, takesPaperNumber } from '../../lib/transactions/paperNumber';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { invoiceSubmitNeeds, NO_RECORD_PERMISSION } from '../../lib/invoices/invoiceSubmitNeeds';
import { accountForMethod, defaultSettlementAccountId } from '../../lib/invoices/settlementAccounts';
import { defaultDueDay } from '../../lib/transactions/documentDueDate';
import { getTodayIsoDate } from '../../utils';
import type { User } from '../../types';
import { renderWithQuery } from './helpers/queryWrapper';

// v12 evaluation: the paper invoice number, the payment days of a customer, what the submit button waits for, and the
// default way of a quick settlement
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
let mayEdit = true;
vi.mock('../../contexts/AuthContext', async original => ({ ...(await original<object>()), useHasPermission: () => mayEdit }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;

interface Init { method?: string; body?: string }
const PAPER = 'شماره فاکتور کاغذی (اختیاری)';
const DUE = 'مهلت پرداخت (اختیاری)';
const BUYER_AND_ITEM = 'خریدار و دست‌کم یک کالا لازم است.';
const FILLED_BY_DAYS = /از مهلت این مشتری \(۳۰ روز\) پر شده است/;
const FILLED_LATER = /هنگام قطعی شدن با مهلت این مشتری \(۳۰ روز\) پر می‌شود/;
const buyer = { id: 31, name: 'مشتری مهلت‌دار', phone: '09120000000', city: 'تهران', paymentDays: 30 };
const draft = {
  docType: 'invoice', status: 'final', currency: 'IRR', buyerName: buyer.name, buyerCity: 'تهران',
  docItems: [{ item: { id: 3, type: 'product', code: 'P-3', name: 'گردنبند نقره', unit: 'عدد', current_stock: 9, stock_WH1: 9 }, quantity: 1, unitPrice: 1000, discount: 0 }],
};

afterEach(() => { cleanup(); fetchJson.mockReset(); mayEdit = true; });

function openForm(saved: Record<string, unknown> | null) {
  fetchJson.mockImplementation((url: string, init?: Init) => {
    if (url === '/warehouses') return Promise.resolve([{ id: 1, name: 'انبار مرکزی', code: 'WH1', is_active: 1 }]);
    if (url.startsWith('/customers/options')) return Promise.resolve({ data: [buyer] });
    if (url.startsWith('/documents/next-ref')) return Promise.resolve({ nextRef: 'INV-1' });
    if (url.startsWith('/drafts/invoice') && !init?.method) return Promise.resolve(saved ? { draft: { payload: saved, isDeleted: 0, updatedAt: '2026-10-03T08:00:00Z' } } : {});
    if (url === '/documents' && init?.method === 'POST') return Promise.resolve({ success: true, docId: 11 });
    return Promise.resolve(url.startsWith('/documents') ? { data: [], total: 0 } : []);
  });
  const admin: User = { id: 1, username: 'admin', full_name: 'مدیر تست', role: 'admin' };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><CreateInvoicePage user={admin} /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const submit = () => screen.getByRole<HTMLButtonElement>('button', { name: INVOICE_SUBMIT_TEXT.submit });
const posted = () => fetchJson.mock.calls.filter(([u, i]) => u === '/documents' && (i as Init)?.method === 'POST').map(([, i]) => JSON.parse(String((i as Init).body)) as Record<string, unknown>);

describe('what the invoice form still waits for', () => {
  it('names only what is missing', () => {
    const whole = { hasBuyer: true, lineCount: 1, itemWaiting: false, rateMissing: false, canRecord: true };
    expect(invoiceSubmitNeeds(whole)).toBeNull();
    expect(invoiceSubmitNeeds({ ...whole, hasBuyer: false, lineCount: 0 })).toBe(BUYER_AND_ITEM);
    expect(invoiceSubmitNeeds({ ...whole, hasBuyer: false, lineCount: 0, rateMissing: true })).toBe('خریدار، دست‌کم یک کالا و نرخ تسعیر لازم است.');
    expect(invoiceSubmitNeeds({ ...whole, lineCount: 0, itemWaiting: true })).toBe('دست‌کم یک کالا لازم است. کالای انتخاب‌شده هنوز به فهرست افزوده نشده است.');
    expect(invoiceSubmitNeeds({ ...whole, canRecord: false, lineCount: 0 })).toBe(NO_RECORD_PERMISSION);
  });

  it('is said beside the button, which names it for a screen reader', async () => {
    openForm(null);
    await waitFor(() => expect(screen.getByText(INVOICE_BUYER_TEXT.placeholder)).toBeTruthy());
    expect(submit().disabled).toBe(true);
    expect(document.getElementById(submit().getAttribute('aria-describedby') ?? '')?.textContent).toBe(BUYER_AND_ITEM);
  });
});

describe('the due day by the payment days of the customer', () => {
  it('counts whole days over months and years, and gives none without days', () => {
    expect([defaultDueDay('2026-12-23', 30), defaultDueDay('2026-02-28 10:00:00', 1), defaultDueDay('2026-12-23', 0)]).toEqual(['2027-01-22', '2026-03-01', '2026-12-23']);
    expect([defaultDueDay('2026-12-23', null), defaultDueDay('', 30), defaultDueDay('1405/10', 30)]).toEqual(['', '', '']);
    expect(['', ' ۳۰ ', '0', 365, 366, '-1', '1.5', 'سی'].map(readPaymentDays)).toEqual([null, 30, 0, 365, 'invalid', 'invalid', 'invalid', 'invalid']);
  });

  it('fills a final invoice, is named under the field, and goes with the paper number to the server', async () => {
    openForm(draft);
    fireEvent.click(await screen.findByText('بازیابی پیش‌نویس'));
    expect(await screen.findByText(FILLED_BY_DAYS)).toBeTruthy();
    expect(field(DUE).value).not.toBe('');
    fireEvent.change(field(PAPER), { target: { value: ' ۱۲۰ ' } });
    expect(submit().getAttribute('aria-describedby')).toBeNull();
    fireEvent.click(submit());
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ dueDate: defaultDueDay(getTodayIsoDate(), 30), paperNumber: '120' });
  });

  it('stays empty once it was emptied by hand', async () => {
    openForm(draft);
    fireEvent.click(await screen.findByText('بازیابی پیش‌نویس'));
    await screen.findByText(FILLED_BY_DAYS);
    fireEvent.click(screen.getByRole('button', { name: 'پاک کردن مهلت پرداخت' }));
    expect(field(DUE).value).toBe('');
    expect(screen.queryByText(FILLED_BY_DAYS)).toBeNull();
    fireEvent.click(submit());
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].dueDate).toBeNull();
  });

  it('fills a draft that was saved before the payment days, whose empty day nobody emptied', () => {
    expect([savedDueDay({ dueDate: '' }), savedDueDay({ dueDate: '2027-01-01' }), savedDueDay({ writtenDueDate: '' }), savedDueDay({ writtenDueDate: null })]).toEqual([null, '2027-01-01', '', null]);
  });

  it('is not written on a proforma, which says when it will be', async () => {
    openForm({ ...draft, status: 'proforma' });
    fireEvent.click(await screen.findByText('بازیابی پیش‌نویس'));
    expect(await screen.findByText(FILLED_LATER)).toBeTruthy();
    expect(field(DUE).value).toBe('');
    fireEvent.click(submit());
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect('dueDate' in posted()[0]).toBe(false);
  });

  it('is a column of the party sheet that says what it changes', () => {
    const party: PlannedParty = { id: 1, name: 'Ali', phone: '09121111111', version: 1, country: 'ایران', partyType: 'customer', paymentDays: 30 };
    const plan = (cells: Record<string, unknown>) => planPartySheet(readPartySheet([{ 'نام طرف حساب': 'Ali', 'شماره تماس': '09121111111', ...cells }]), [party], true, {})[0].plan;
    const days = (cell: unknown) => {
      const row = plan({ [PAYMENT_DAYS_LABEL]: cell });
      return row.action === 'update' ? row.changes.filter(c => c.label === PAYMENT_DAYS_LABEL).map(c => `${c.from}>${c.to}`).join() : `${row.action}: ${'message' in row ? row.message : ''}`;
    };
    expect([days('45'), days(0)]).toEqual(['۳۰>۴۵', '۳۰>۰']);
    // an empty cell leaves what is stored, like every other column
    expect(days('')).not.toContain('>');
    expect(days('زیاد')).toBe(`error: ${PAYMENT_DAYS_ERROR}`);
    expect(plan({ [PAYMENT_DAYS_LABEL]: 10, 'نوع طرف حساب': 'تامین‌کننده' }).action).toBe('error');
  });
});

const invoice: InvoiceListDocument = { id: 9, version: 3, type: 'invoice', status: 'final', ref_number: 'INV-9', date: '2026-12-01', currency: 'IRR', totalAmount: 1_000 };
function DetailsHost({ doc }: { doc: InvoiceListDocument }) {
  const [shown, setShown] = useState(doc);
  return <InvoiceDetailsPaperNumber doc={shown} onChanged={change => setShown(current => ({ ...current, ...change }))} onSavingChange={() => undefined} locked={false} onEditingChange={() => undefined} />;
}

describe('the number of the paper invoice', () => {
  it('belongs to sales documents and is kept in Latin digits', () => {
    expect(['invoice', 'proforma', 'receipt', 'return', undefined].map(takesPaperNumber)).toEqual([true, true, false, false, false]);
    expect(cleanPaperNumber(' الف-۱۲۳ ')).toBe('الف-123');
    // marks that no one sees make no number and no second one
    expect([cleanPaperNumber('\u200c'), cleanPaperNumber('\u200f\u200e\u061c'), cleanPaperNumber('\u200f12\u200c0')]).toEqual(['', '', '120']);
    expect(cleanPaperNumber('سری\u200cب 5')).toBe('سری\u200cب 5');
  });

  it('is written and taken off on a recorded document over the version it shows', async () => {
    let version = 3;
    fetchJson.mockImplementation((_url: string, init?: Init) => Promise.resolve({ success: true, paperNumber: JSON.parse(String(init?.body)).paperNumber, version: ++version }));
    renderWithQuery(<DetailsHost doc={invoice} />);
    const type = (text: string) => fireEvent.change(screen.getByLabelText('شماره فاکتور کاغذی:'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت شماره کاغذی' }));
    type('۴۵');
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(screen.getByText('۴۵')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'تغییر شماره کاغذی' }));
    type('');
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(screen.getByText('ندارد')).toBeTruthy());
    const sent = fetchJson.mock.calls.filter(([u]) => u === '/documents/9/paper-number').map(([, i]) => JSON.parse(String((i as Init).body)));
    expect(sent).toEqual([{ paperNumber: '45', version: 3 }, { paperNumber: null, version: 4 }]);
  });

  it('is only read by a user without documents.edit, and has no row on a purchase', () => {
    mayEdit = false;
    renderWithQuery(<DetailsHost doc={{ ...invoice, paperNumber: '77' }} />);
    expect(screen.getByText('۷۷')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    mayEdit = true;
    renderWithQuery(<DetailsHost doc={{ ...invoice, type: 'receipt' }} />);
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('is on the row of the list and on the print', () => {
    renderWithQuery(<table><tbody><InvoiceListRow doc={{ ...invoice, paperNumber: '77' }} actions={{ access: {} } as InvoiceListActions} /></tbody></table>);
    expect(screen.getByTitle('شماره فاکتور کاغذی: ۷۷').textContent).toContain('۷۷');
    cleanup();
    fetchJson.mockResolvedValue([]);
    renderWithQuery(<InvoicePrintView printedDoc={{ ...invoice, paperNumber: '77', items: [] }} />);
    expect(screen.getByText('شماره فاکتور کاغذی:').parentElement?.textContent).toContain('۷۷');
  });
});

describe('the account of a quick settlement', () => {
  it('is a bank account first, in line with the transfer that is chosen first', () => {
    const account = (id: number, type: string) => ({ id, type, currency: 'IRR' });
    expect(defaultSettlementAccountId([account(1, 'cash'), account(2, 'pos'), account(3, 'bank')], 'IRR')).toBe(3);
    expect(defaultSettlementAccountId([account(1, 'cash'), account(2, 'pos')], 'IRR')).toBe(2);
  });

  it('goes with the chosen way of paying, also for the next document', async () => {
    const accounts = [{ id: 1, title: 'بانک الف', type: 'bank', code: '11' }, { id: 2, title: 'بانک ب', type: 'bank', code: '12' }, { id: 3, title: 'دستگاه', type: 'pos', code: '13' }];
    expect([accountForMethod(accounts, 'IRR', 'pos', 1), accountForMethod(accounts, 'IRR', 'bank_transfer', 2), accountForMethod(accounts, 'IRR', 'cash', 2)]).toEqual([3, 2, 2]);
    // without a card reader, the cash box of the way chosen before does not stay
    expect(accountForMethod([{ id: 5, type: 'cash' }, { id: 6, type: 'bank' }], 'IRR', 'pos', 5)).toBe(6);
    fetchJson.mockImplementation((url: string) => Promise.resolve(url === '/accounting/bank-accounts/options' ? accounts : { success: true }));
    const settlement = (doc: { id: number } | null) => (
      <QueryClientProvider client={client}><InvoiceSettlementModal isOpen={doc !== null} onClose={vi.fn()} onSuccess={vi.fn()} document={doc && { ...doc, type: 'invoice', ref_number: 'INV', currency: 'IRR', payableAmount: 1_000, remainingAmount: 1_000 } as never} /></QueryClientProvider>
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(settlement({ id: 9 }));
    await screen.findByDisplayValue(/بانک الف/);
    fireEvent.click(screen.getByText(PAYMENT_METHOD_LABELS.pos));
    rerender(settlement(null));
    rerender(settlement({ id: 10 }));
    await screen.findByDisplayValue(/دستگاه/);
    fireEvent.click(screen.getByText('تایید و ثبت تسویه'));
    await waitFor(() => expect(fetchJson).toHaveBeenCalledWith('/accounting/treasury', expect.anything()));
    const [, init] = fetchJson.mock.calls.find(([u]) => u === '/accounting/treasury') as [string, { body: string }];
    expect(JSON.parse(init.body)).toMatchObject({ documentId: 10, method: 'pos', bankAccountId: 3 });
  });
});
