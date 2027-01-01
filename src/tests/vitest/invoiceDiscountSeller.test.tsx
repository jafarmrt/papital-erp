import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import CreateInvoicePage from '../../pages/CreateInvoicePage';
import InvoicePrintView from '../../components/InvoicePrintView';
import DocumentDetailsPreview from '../../components/approval/DocumentDetailsPreview';
import { LineDiscountField } from '../../components/invoices/create/LineDiscountField';
import { INVOICE_SUBMIT_TEXT } from '../../components/invoices/create/InvoiceSubmitBar';
import { InvoiceDetailsItemsTable } from '../../components/invoices/list/InvoiceDetailsItemsTable';
import { InvoiceDetailsSeller } from '../../components/invoices/list/InvoiceDetailsSeller';
import { InvoiceListRow } from '../../components/invoices/list/InvoiceListRow';
import { SalesReportFilters } from '../../components/reports/sales/SalesReportFilters';
import type { InvoiceListActions } from '../../hooks/invoices/useInvoiceListActions';
import { planPartySheet, readPartySheet } from '../../lib/customers/partyExcelRows';
import type { PlannedParty } from '../../lib/customers/partyImportPlan';
import { draftOfSalesSheet, withFactor, withLineField, withDiscountPercent } from '../../lib/documents/salesCorrectionForm';
import type { SalesCorrectionSheet } from '../../lib/documents/salesCorrection';
import { recordedOwnDiscount, sentDiscount } from '../../lib/invoices/invoiceDiscount';
import { addInvoiceLine, quantityOnLines, type InvoiceDocItem } from '../../lib/invoices/invoiceForm';
import { proformaLineShortages } from '../../lib/invoices/proformaLineShortage';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { underListLine } from '../../lib/invoices/underListPrice';
import { defaultSalesParams, salesFilterMeta } from '../../lib/reports/salesReport';
import { CUSTOMER_DISCOUNT_PERCENT_LABEL, DISCOUNT_PERCENT_ERROR, percentDiscountOf, readDiscountPercent, shownDiscountPercent } from '../../lib/transactions/discountPercent';
import type { User } from '../../types';
import { renderWithQuery } from './helpers/queryWrapper';

// v12 evaluation: percent discounts, the seller of a sale, and the notice of a sale under the list price
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
let mayEdit = true;
vi.mock('../../contexts/AuthContext', async original => ({ ...(await original<object>()), useHasPermission: () => mayEdit, useHasAnyPermission: () => true }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;

interface Init { method?: string; body?: string }
const INVOICE_PERCENT = 'تخفیف کل فاکتور (درصد)';
const buyer = { id: 31, name: 'همکار نمونه', phone: '09120000000', city: 'تهران', paymentDays: null, discountPercent: 10 };
const good = (id: number, name: string) => ({ id, type: 'product', code: `P-${id}`, name, unit: 'عدد', current_stock: 9, stock_WH1: 9 });
const draft = {
  docType: 'invoice', status: 'final', currency: 'IRR', buyerName: buyer.name, buyerCity: 'تهران', seller: { id: 7, name: 'فروشنده نمونه' },
  docItems: [
    { item: good(3, 'گردنبند'), quantity: 3, unitPrice: 33_335, discount: 0 },
    { item: good(4, 'دستبند'), quantity: 1, unitPrice: 50_000, discount: 0, discountPercent: 20 },
    { item: good(5, 'انگشتر'), quantity: 1, unitPrice: 50_000, discount: 0, ownDiscount: true },
  ],
};

afterEach(() => { cleanup(); fetchJson.mockReset(); mayEdit = true; });

function openForm(saved: Record<string, unknown>) {
  fetchJson.mockImplementation((url: string, init?: Init) => {
    if (url === '/warehouses') return Promise.resolve([{ id: 1, name: 'انبار مرکزی', code: 'WH1', is_active: 1 }]);
    if (url.startsWith('/customers/options')) return Promise.resolve({ data: [buyer] });
    if (url.startsWith('/documents/next-ref')) return Promise.resolve({ nextRef: 'INV-1' });
    if (url.startsWith('/items/prices/lowest')) return Promise.resolve([{ itemId: 3, price: '33335' }, { itemId: 4, price: '50000' }, { itemId: 5, price: '50000' }]);
    if (url.startsWith('/drafts/invoice') && !init?.method) return Promise.resolve({ draft: { payload: saved, isDeleted: 0, updatedAt: '2026-10-03T08:00:00Z' } });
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
const posted = () => fetchJson.mock.calls.filter(([u, i]) => u === '/documents' && (i as Init)?.method === 'POST').map(([, i]) => JSON.parse(String((i as Init).body)) as Record<string, unknown> & { items: unknown[] });

describe('the percent discount', () => {
  it('is a whole rial, every stored decimal of another currency, and never above the line', () => {
    expect([percentDiscountOf(3, 33_335, 7.5, 'IRR').toNumber(), percentDiscountOf(2, 12.345, 5, 'EUR').toNumber(), percentDiscountOf(0.3, 1, 100, 'IRR').toNumber()]).toEqual([7_500, 1.2345, 0]);
    expect(percentDiscountOf(0.7, 1, 100, 'IRR').toNumber()).toBe(0.7);
    expect(['', ' ۱۲٫۵٪ ', '0', 100, '100.1', '-1', '1.23456', 'ده'].map(readDiscountPercent)).toEqual([null, 12.5, 0, 100, 'invalid', 'invalid', 'invalid', 'invalid']);
  });

  it('is shown only while the amount is still that percent of the price', () => {
    const line = { quantity: 2, unitPrice: 50_000, discount: 10_000, discountPercent: 10 };
    expect([shownDiscountPercent(line, 'IRR'), shownDiscountPercent({ ...line, unitPrice: 60_000 }, 'IRR'), shownDiscountPercent({ ...line, discountPercent: null }, 'IRR')]).toEqual([10, null, null]);
  });

  it('of a recorded proforma comes back to the form as it was written', () => {
    const back = (discount: number, discountPercent: number | null, invoicePercent: number | null) => sentDiscount(recordedOwnDiscount({ discount, discountPercent }, invoicePercent), invoicePercent);
    expect([back(5_000, 10, 10), back(10_000, 20, 10), back(500, null, 10), back(0, null, 10), back(0, null, null)]).toEqual([{}, { discountPercent: 20 }, { discount: 500 }, { discount: 0 }, { discount: 0 }]);
  });

  it('fills from the customer, goes to every line without a discount of its own, and leaves the amounts to the server', async () => {
    openForm(draft);
    fireEvent.click(await screen.findByText('بازیابی پیش‌نویس'));
    const field = await screen.findByLabelText<HTMLInputElement>(INVOICE_PERCENT);
    await waitFor(() => expect(field.value).toBe('۱۰'));
    expect(screen.getByText(/از تخفیف همیشگی این مشتری \(۱۰٪\)/)).toBeTruthy();
    // 100,005 at 10 percent, 50,000 at its own 20, and nothing on the line with a written 0
    expect(screen.getByText('تخفیف‌ها').parentElement?.textContent).toContain('۲۰٬۰۰۱');
    fireEvent.click(screen.getByRole('button', { name: INVOICE_SUBMIT_TEXT.submit }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ discountPercent: 10, sellerPersonnelId: 7 });
    expect(posted()[0].items).toEqual([3, 4, 5].map((itemId, i) => ({
      itemId, quantity: [3, 1, 1][i], unit_price: [33_335, 50_000, 50_000][i], location: 'WH1', ...[{}, { discountPercent: 20 }, { discount: 0 }][i],
    })));
  });

  it('stays off once it was emptied by hand, and a percent above 100 is not sent', async () => {
    openForm(draft);
    fireEvent.click(await screen.findByText('بازیابی پیش‌نویس'));
    const field = await screen.findByLabelText<HTMLInputElement>(INVOICE_PERCENT);
    await waitFor(() => expect(field.value).toBe('۱۰'));
    fireEvent.change(field, { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: INVOICE_SUBMIT_TEXT.submit }));
    fireEvent.change(field, { target: { value: '' } });
    expect(posted()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: INVOICE_SUBMIT_TEXT.submit }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0].discountPercent).toBeNull();
    expect(posted()[0].items[0]).toMatchObject({ discount: 0 });
  });

  it('of a line says its amount while it is written, and another kind starts empty', () => {
    const onChange = vi.fn();
    const onKindChange = vi.fn();
    render(<LineDiscountField kind="percent" onKindChange={onKindChange} value={10} onChange={onChange} quantity={3} unitPrice={33_335} currency="IRR" invoicePercent={null} />);
    expect(screen.getByText(/۱۰٬۰۰۱/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('نوع تخفیف ردیف'), { target: { value: 'amount' } });
    expect([onKindChange.mock.calls, onChange.mock.calls]).toEqual([[['amount']], [['']]]);
  });

  it('stands beside the amount in the details, the print and the approval', () => {
    fetchJson.mockResolvedValue([]);
    const doc: InvoiceListDocument = { id: 9, type: 'invoice', status: 'final', ref_number: 'INV-9', date: '2026-12-01', currency: 'IRR', totalAmount: 90_000, items: [{ id: 1, item_id: 3, name: 'گردنبند', quantity: 2, unit_price: 50_000, discount: 10_000, discountPercent: 10 }] };
    renderWithQuery(<InvoiceDetailsItemsTable selectedDocDetails={doc} read={{ loading: false, error: null, known: true, retry: () => undefined } as never} />);
    expect(screen.getByText('(۱۰٪)')).toBeTruthy();
    cleanup();
    renderWithQuery(<InvoicePrintView printedDoc={doc} />);
    expect(screen.getByText('(۱۰٪)')).toBeTruthy();
    cleanup();
    renderWithQuery(<DocumentDetailsPreview docDetails={doc as never} isLoadingDoc={false} />);
    expect(screen.getByText('(۱۰٪)')).toBeTruthy();
  });

  it('follows another price in the correction window until a discount is typed', () => {
    const line = (documentItemId: number, discount: number, discountPercent: number | null) => ({ documentItemId, itemId: documentItemId, itemCode: 'A', itemName: 'A', unit: 'عدد', quantity: 2, returned: 0, sold: 2, issuedUnitPrice: 50_000, issuedDiscount: discount, unitPrice: 50_000, discount, discountPercent });
    const sheet: SalesCorrectionSheet = { documentId: 1, refNumber: '1', date: '2026-12-01', partyName: '', currency: 'IRR', version: 1, earliestDate: '2026-12-01', corrections: [], lines: [line(1, 10_000, 10), line(2, 5_000, null), line(3, 700, 10)] };
    const start = draftOfSalesSheet(sheet, '2026-12-02');
    const of = (draft: typeof start) => draft.lines.map(l => `${l.unitPrice}/${l.discount}/${l.discountPercent}`);
    // the third one no longer is its percent, so it is an amount
    expect(of(start)).toEqual(['50000/10000/10', '50000/5000/null', '50000/700/null']);
    const cheaper = [1, 2].reduce((draft, id) => withLineField(sheet, draft, id, 'unitPrice', 40_000), start);
    expect(of(cheaper).slice(0, 2)).toEqual(['40000/8000/10', '40000/5000/null']);
    const typed = withLineField(sheet, cheaper, 1, 'discount', 3_000);
    expect(of(withLineField(sheet, typed, 1, 'unitPrice', 45_000))[0]).toBe('45000/3000/null');
    expect(of(withFactor(sheet, start, '1.00001'))[0]).toBe('50001/10000/10');
    expect(of(withLineField(sheet, withDiscountPercent(sheet, start, '20'), 2, 'unitPrice', 10_000))[1]).toBe('10000/4000/20');
  });

  it('is a column of the party sheet, which refuses the fraction Excel keeps for a percent cell', () => {
    const party: PlannedParty = { id: 1, name: 'Ali', phone: '09121111111', version: 1, country: 'ایران', partyType: 'customer', discountPercent: 10 };
    const plan = (cells: Record<string, unknown>) => planPartySheet(readPartySheet([{ 'نام طرف حساب': 'Ali', 'شماره تماس': '09121111111', ...cells }]), [party], true, {})[0].plan;
    const percent = (cell: unknown) => {
      const row = plan({ [CUSTOMER_DISCOUNT_PERCENT_LABEL]: cell });
      return row.action === 'update' ? row.changes.filter(c => c.label === CUSTOMER_DISCOUNT_PERCENT_LABEL).map(c => `${c.from}>${c.to}`).join() : row.action;
    };
    expect([percent('12.5'), percent(0.05), percent('زیاد')]).toEqual(['۱۰>۱۲٫۵', 'error', 'error']);
    expect(percent('')).not.toContain('>');
    expect(plan({ [CUSTOMER_DISCOUNT_PERCENT_LABEL]: 'زیاد' })).toMatchObject({ message: DISCOUNT_PERCENT_ERROR });
  });
});

const invoice: InvoiceListDocument = { id: 9, version: 3, type: 'invoice', status: 'final', ref_number: 'INV-9', date: '2026-12-01', currency: 'IRR', totalAmount: 1_000 };
function SellerHost({ doc }: { doc: InvoiceListDocument }) {
  const [shown, setShown] = useState(doc);
  return <InvoiceDetailsSeller doc={shown} onChanged={change => setShown(current => ({ ...current, ...change }))} onSavingChange={() => undefined} locked={false} onEditingChange={() => undefined} />;
}

describe('the seller of a sale', () => {
  it('is named and taken off on a recorded document over the version it shows', async () => {
    let version = 3;
    fetchJson.mockImplementation((url: string, init?: Init) => {
      if (init?.method === 'PUT') return Promise.resolve({ success: true, sellerPersonnelId: JSON.parse(String(init.body)).sellerPersonnelId, version: ++version });
      return Promise.resolve(url.startsWith('/personnel') ? { data: [{ id: 7, fullName: 'فروشنده نمونه' }] } : []);
    });
    renderWithQuery(<SellerHost doc={{ ...invoice, sellerPersonnelId: 5, sellerName: 'نفر پیشین' }} />);
    expect(screen.getByText('نفر پیشین')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'تغییر فروشنده' }));
    fireEvent.click(screen.getByText('نفر پیشین'));
    fireEvent.click(await screen.findByText('فروشنده نمونه'));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'تغییر فروشنده' })).toBeTruthy());
    expect(screen.getByText('فروشنده نمونه')).toBeTruthy();
    const sent = fetchJson.mock.calls.filter(([u]) => u === '/documents/9/seller').map(([, i]) => JSON.parse(String((i as Init).body)));
    expect(sent).toEqual([{ sellerPersonnelId: 7, version: 3 }]);
  });

  it('is only read without documents.edit, has no row on a purchase, and stands on the row of the list', () => {
    mayEdit = false;
    renderWithQuery(<SellerHost doc={{ ...invoice, sellerPersonnelId: 5, sellerName: 'نفر' }} />);
    expect([screen.getByText('نفر').textContent, screen.queryByRole('button')]).toEqual(['نفر', null]);
    cleanup();
    mayEdit = true;
    renderWithQuery(<SellerHost doc={{ ...invoice, type: 'receipt' }} />);
    expect(screen.queryByRole('region')).toBeNull();
    cleanup();
    renderWithQuery(<table><tbody><InvoiceListRow doc={{ ...invoice, sellerName: 'نفر' }} actions={{ access: {} } as InvoiceListActions} /></tbody></table>);
    expect(screen.getByText('فروشنده: نفر')).toBeTruthy();
  });

  it('is a filter of the sales report, named in its heading', async () => {
    fetchJson.mockImplementation((url: string) => Promise.resolve(url === '/documents/sellers' ? [{ id: 7, name: 'فروشنده نمونه' }] : []));
    const onChange = vi.fn();
    const params = defaultSalesParams('2026-12-20');
    renderWithQuery(<SalesReportFilters params={params} labels={{}} todayIso="2026-12-20" onChange={onChange} />);
    await screen.findByRole('option', { name: 'فروشنده نمونه' });
    fireEvent.change(screen.getByLabelText('فروشنده', { selector: 'select[aria-label]' }), { target: { value: '7' } });
    expect(onChange).toHaveBeenLastCalledWith({ sellerId: '7' }, { seller: 'فروشنده نمونه' });
    expect([salesFilterMeta({ sellerId: '7' }, { seller: 'الف' }), salesFilterMeta({ sellerId: 'none' })]).toEqual([[['فروشنده', 'الف']], [['فروشنده', 'بی فروشنده']]]);
  });
});

describe('a sale under the list price', () => {
  const line = (unitPrice: number, discount = 0) => ({ itemName: 'A', quantity: 3, unitPrice, discount });
  it('is judged after the discount, by the list less what the customer always gets, and not by the last decimal', () => {
    expect(underListLine(line(100_000), 100_000, null, 'IRR')).toBeNull();
    expect(underListLine(line(100_000, 3_000), 100_000, null, 'IRR')).toEqual({ itemName: 'A', netUnitPrice: 99_000, listPrice: 100_000 });
    expect([underListLine(line(90_000), 100_000, 10, 'IRR'), underListLine(line(33_333, 10_001), 33_333, 10, 'IRR'), underListLine(line(1), undefined, null, 'IRR')]).toEqual([null, null, null]);
    expect(underListLine(line(2.4999), 2.5, null, 'EUR')).toMatchObject({ netUnitPrice: 2.4999 });
  });

  it('is said on the line and beside the button, and stops nothing', async () => {
    openForm({ ...draft, docItems: [draft.docItems[0], draft.docItems[1]] });
    fireEvent.click(await screen.findByText('بازیابی پیش‌نویس'));
    const notice = await screen.findByRole('status', { name: 'زیر قیمت فهرست' });
    // the first line has only the usual 10 percent of this customer; the second one has 20
    expect(notice.textContent).toContain('۱ ردیف زیر قیمت فهرست است، حتی با تخفیف همیشگی ۱۰٪ این مشتری');
    expect(notice.textContent).toContain('دستبند: هر واحد ۴۰٬۰۰۰ ریال پس از تخفیف؛ پایین‌ترین قیمت فهرست در روز سند ۵۰٬۰۰۰ ریال');
    fireEvent.click(screen.getByRole('button', { name: INVOICE_SUBMIT_TEXT.submit }));
    await waitFor(() => expect(posted()).toHaveLength(1));
  });
});

describe('an item added again', () => {
  const added = (quantity: number, over: Partial<InvoiceDocItem> = {}) => ({ item: { id: 1, name: 'A', code: 'A', unit: 'u', current_stock: 5, stock_W1: 5 }, quantity, unitPrice: 800, discount: 0, ...over }) as unknown as InvoiceDocItem;
  const linesOf = (...lines: InvoiceDocItem[]) => lines.reduce<InvoiceDocItem[]>((all, l) => addInvoiceLine(all, l, 'W1'), []);

  it('joins its line only with the same price and discount, and is never sold at the terms of another line', () => {
    expect(linesOf(added(0.1), added(0.2)).map(l => l.quantity)).toEqual([0.3]);
    expect(linesOf(added(1, { discountPercent: 25 }), added(2, { discountPercent: 25 })).map(l => [l.quantity, l.discountPercent])).toEqual([[3, 25]]);
    for (const other of [{ unitPrice: 700 }, { discountPercent: 25 }, { discount: 50, ownDiscount: true }, { ownDiscount: true }]) {
      expect(linesOf(added(2), added(1, other))).toEqual([added(2), added(1, other)]);
    }
    expect(linesOf(added(2, { discount: 50, ownDiscount: true }), added(1, { discount: 50, ownDiscount: true }))).toHaveLength(2);
  });

  it('is measured against the stock with all its lines', () => {
    const lines = linesOf(added(4), added(2, { discountPercent: 25 }));
    expect([quantityOnLines(lines, 1, 'W1', 'W1'), quantityOnLines(lines, 1, 'W2', 'W1')]).toEqual([6, 0]);
    expect(proformaLineShortages(lines, { docType: 'proforma', status: 'proforma', headerLocation: 'W1' })).toEqual([{ requested: 6, sellable: 5 }, { requested: 6, sellable: 5 }]);
  });
});
