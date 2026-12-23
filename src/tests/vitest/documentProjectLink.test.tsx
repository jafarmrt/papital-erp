import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { renderWithQuery } from './helpers/queryWrapper';

/**
 * v12 (full review fixes, package 11): the production project of a sales document on its form, in the details window of a
 * recorded one and on the project's page.
 */
const fetchJson = vi.fn();
const confirmAction = vi.fn(async () => true);
let permissions: string[] = [];
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../components/ConfirmDialogHost', () => ({ confirmAction: () => confirmAction() }));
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
import { InvoiceDetailsModal } from '../../components/invoices/list/InvoiceDetailsModal';
import { InvoiceDetailsProject } from '../../components/invoices/list/InvoiceDetailsProject';
import { ProjectSalesDocuments } from '../../components/project/workspace/ProjectSalesDocuments';
import { codeInText } from '../../utils';
import { projectLabelOf, takesProjectLink } from '../../lib/transactions/documentProject';
import { invoiceFormFromDocument, invoiceProjectOf, type InvoiceDocumentDetails } from '../../lib/invoices/invoiceForm';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';

const CONFLICT_TEXT = 'سند تغییر کرده است';

interface Init { method?: string; body?: string }
const picks = [
  { id: 4, projectCode: 'PRJ-4', title: 'ست نامزدی', status: 'in_progress', customerName: 'گالری' },
  { id: 5, projectCode: 'PRJ-5', title: 'سفارش کهنه', status: 'cancelled', customerName: 'گالری' },
];
const invoice: InvoiceListDocument = { id: 9, version: 3, type: 'invoice', status: 'final', ref_number: '1001', date: '2026-10-03', currency: 'IRR', buyer_name: 'گالری', payableAmount: 2000, projectId: null, projectCode: null, projectTitle: null };
const sentTo = (url: string) => fetchJson.mock.calls.filter(([u, i]) => u === url && (i as Init | undefined)?.method === 'PUT').map(([, i]) => JSON.parse(String((i as Init).body)) as unknown);

beforeEach(() => { permissions = ['documents.view', 'documents.edit']; });
afterEach(() => { cleanup(); vi.clearAllMocks(); fetchJson.mockReset(); });

describe('the project of a sales document', () => {
  it('is named by its title and code and belongs to invoices and proformas only', () => {
    expect(projectLabelOf({ title: ' ست نامزدی ', projectCode: 'PRJ-4' })).toBe(`ست نامزدی (${codeInText('PRJ-۴')})`);
    expect(projectLabelOf({ title: '', projectCode: 'PRJ-4' })).toBe(codeInText('PRJ-4'));
    expect(projectLabelOf({ title: 'ست نامزدی', projectCode: null })).toBe('ست نامزدی');
    expect(['invoice', 'proforma', 'remittance', 'receipt', 'return', undefined].map(takesProjectLink)).toEqual([true, true, false, false, false, false]);
  });

  it('opens on the form from the document, and a saved draft of before the field has none', () => {
    const doc = { id: 5, type: 'proforma', status: 'proforma', items: [], projectId: 4, projectTitle: 'ست نامزدی', projectCode: 'PRJ-4' } as unknown as InvoiceDocumentDetails;
    expect(invoiceFormFromDocument(doc, undefined).project).toEqual({ id: 4, label: `ست نامزدی (${codeInText('PRJ-۴')})` });
    expect(invoiceFormFromDocument({ ...doc, projectId: null }, undefined).project).toBeNull();
    expect(invoiceProjectOf(undefined)).toBeNull();
    expect(invoiceProjectOf({ id: 'x' })).toBeNull();
    expect(invoiceProjectOf({ id: 4, label: 'ست' })).toEqual({ id: 4, label: 'ست' });
  });
});

function DetailsHost({ doc }: { doc: InvoiceListDocument }) {
  const [shown, setShown] = useState(doc);
  return <InvoiceDetailsProject doc={shown} onChanged={change => setShown(current => ({ ...current, ...change }))} onSavingChange={() => undefined} locked={false} onEditingChange={() => undefined} />;
}

describe('the project row of the details window', () => {
  const server = (after: Partial<InvoiceListDocument>, answer: () => Promise<unknown> = () => Promise.resolve({ success: true, projectId: 4, version: 4 })) => fetchJson.mockImplementation((url: string, init?: Init) => {
    if (url.startsWith('/projects/options')) return Promise.resolve({ success: true, data: picks });
    if (url === '/documents/9/project' && init?.method === 'PUT') return answer();
    if (url === '/documents/9') return Promise.resolve({ ...invoice, ...after });
    return Promise.resolve([]);
  });

  it('puts a final invoice on an open project over the version it shows, and goes on from the answer without another read', async () => {
    server({});
    renderWithQuery(<DetailsHost doc={invoice} />);
    fireEvent.click(screen.getByRole('button', { name: 'انتخاب پروژه' }));
    expect((screen.getByRole('button', { name: 'ذخیره' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'پروژهٔ این فروش' }));
    const cancelled = await screen.findByRole('option', { name: /سفارش کهنه/ });
    expect(cancelled.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('option', { name: /ست نامزدی/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(screen.getByText(`ست نامزدی (${codeInText('PRJ-۴')})`)).toBeTruthy());
    expect(sentTo('/documents/9/project')).toEqual([{ projectId: 4, version: 3 }]);
    fireEvent.click(screen.getByRole('button', { name: 'تغییر پروژه' }));
    fireEvent.click(screen.getByRole('button', { name: 'پروژهٔ این فروش' }));
    fireEvent.click(await screen.findByRole('option', { name: /بی پروژه/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(sentTo('/documents/9/project')).toEqual([{ projectId: 4, version: 3 }, { projectId: null, version: 4 }]));
    expect(fetchJson.mock.calls.some(([u]) => u === '/documents/9')).toBe(false);
  });

  it('a conflict whose document can not be read again asks to open the window again', async () => {
    fetchJson.mockImplementation((url: string, init?: Init) => {
      if (init?.method === 'PUT') return Promise.reject(Object.assign(new Error(CONFLICT_TEXT), { code: 'OCC_CONFLICT' }));
      return url === '/documents/9' ? Promise.reject(new Error('offline')) : Promise.resolve({ data: picks });
    });
    renderWithQuery(<DetailsHost doc={{ ...invoice, projectId: 4, projectTitle: 'ست نامزدی', projectCode: 'PRJ-4' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'تغییر پروژه' }));
    fireEvent.click(screen.getByRole('button', { name: 'پروژهٔ این فروش' }));
    fireEvent.click(await screen.findByRole('option', { name: /بی پروژه/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('سند دوباره خوانده نشد؛ پنجره را ببندید و باز کنید.'));
    expect(toast.error).toHaveBeenCalledWith(CONFLICT_TEXT);
  });

  it('after a colleague\'s change it shows their project first, and only a new choice is sent over the new version', async () => {
    const conflict = () => Promise.reject(Object.assign(new Error(CONFLICT_TEXT), { code: 'OCC_CONFLICT' }));
    server({ projectId: 5, projectTitle: 'سفارش کهنه', projectCode: 'PRJ-5', version: 7 }, conflict);
    renderWithQuery(<DetailsHost doc={{ ...invoice, projectId: 4, projectTitle: 'ست نامزدی', projectCode: 'PRJ-4' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'تغییر پروژه' }));
    fireEvent.click(screen.getByRole('button', { name: 'پروژهٔ این فروش' }));
    fireEvent.click(await screen.findByRole('option', { name: /بی پروژه/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(CONFLICT_TEXT));
    expect(sentTo('/documents/9/project')).toEqual([{ projectId: null, version: 3 }]);
    await waitFor(() => expect(screen.getByText(`سفارش کهنه (${codeInText('PRJ-۵')})`)).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'ذخیره' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'تغییر پروژه' }));
    fireEvent.click(screen.getByRole('button', { name: 'پروژهٔ این فروش' }));
    fireEvent.click(await screen.findByRole('option', { name: /بی پروژه/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(sentTo('/documents/9/project')).toEqual([{ projectId: null, version: 3 }, { projectId: null, version: 7 }]));
  });

  it('a list read again while the project is chosen does not change the version that is sent', async () => {
    server({ projectId: 4, projectTitle: 'ست نامزدی', projectCode: 'PRJ-4', version: 4 });
    const row = (doc: InvoiceListDocument) => <InvoiceDetailsProject doc={doc} onChanged={() => undefined} onSavingChange={() => undefined} locked={false} onEditingChange={() => undefined} />;
    const { rerender } = renderWithQuery(row(invoice));
    fireEvent.click(screen.getByRole('button', { name: 'انتخاب پروژه' }));
    rerender(row({ ...invoice, version: 6 }));
    fireEvent.click(screen.getByRole('button', { name: 'پروژهٔ این فروش' }));
    fireEvent.click(await screen.findByRole('option', { name: /ست نامزدی/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(sentTo('/documents/9/project')).toEqual([{ projectId: 4, version: 3 }]));
  });

  it('the details window does not close while the project is being saved', async () => {
    let answer: (value: unknown) => void = () => undefined;
    server({ projectId: 4, projectTitle: 'ست نامزدی', projectCode: 'PRJ-4', version: 4 }, () => new Promise(resolve => { answer = resolve; }));
    const close = vi.fn();
    renderWithQuery(<InvoiceDetailsModal selectedDocDetails={invoice} setSelectedDocDetails={close} setSettlementDoc={() => undefined}
      printFromDetails={() => undefined} loadData={() => undefined} reload={() => undefined} canSettle={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'انتخاب پروژه' }));
    fireEvent.click(screen.getByRole('button', { name: 'پروژهٔ این فروش' }));
    fireEvent.click(await screen.findByRole('option', { name: /ست نامزدی/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    const closers = () => ['بستن', 'بستن پنجره', 'چاپ فاکتور رسمی'].map(name => screen.getByRole('button', { name }) as HTMLButtonElement);
    await waitFor(() => expect(closers().every(b => b.disabled)).toBe(true));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(close).not.toHaveBeenCalled();
    answer({ success: true, projectId: 4, version: 4 });
    await waitFor(() => expect(closers().every(b => !b.disabled)).toBe(true));
    // the answer is laid over the document the window holds by then (a settlement may have changed its amounts meanwhile)
    const update = close.mock.calls[0][0] as (current: InvoiceListDocument) => InvoiceListDocument;
    expect(update({ ...invoice, paidAmount: 500 })).toMatchObject({ id: 9, paidAmount: 500, projectId: 4, version: 4 });
    expect(update({ ...invoice, id: 77 })).toEqual({ ...invoice, id: 77 });
  });

  it('a reader sees the project without a button, and nothing on a document without one or a stock document', () => {
    permissions = ['documents.view'];
    const named = { ...invoice, projectId: 4, projectTitle: 'ست نامزدی', projectCode: 'PRJ-4' };
    renderWithQuery(<InvoiceDetailsProject doc={named} onChanged={() => undefined} onSavingChange={() => undefined} locked={false} onEditingChange={() => undefined} />);
    expect(screen.getByText(`ست نامزدی (${codeInText('PRJ-۴')})`)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    renderWithQuery(<InvoiceDetailsProject doc={invoice} onChanged={() => undefined} onSavingChange={() => undefined} locked={false} onEditingChange={() => undefined} />);
    expect(screen.queryByText('پروژه:')).toBeNull();
    cleanup();
    permissions = ['documents.view', 'documents.edit'];
    renderWithQuery(<InvoiceDetailsProject doc={{ ...named, type: 'remittance' }} onChanged={() => undefined} onSavingChange={() => undefined} locked={false} onEditingChange={() => undefined} />);
    expect(screen.queryByText('پروژه:')).toBeNull();
  });
});

describe('the sales documents on the project page', () => {
  const project = { id: 7, status: 'in_progress', customer_name: 'گالری' };
  const linked = { ...invoice, projectId: 7 };
  const free: InvoiceListDocument = { ...invoice, id: 12, version: 1, type: 'proforma', status: 'proforma', ref_number: '55' };
  const page = (rows: InvoiceListDocument[]) => ({ data: rows, total: rows.length, page: 1, totalPages: 1 });
  const server = (rows: InvoiceListDocument[]) => fetchJson.mockImplementation((url: string, init?: Init) => {
    if (init?.method === 'PUT') return Promise.resolve({ success: true });
    const query = new URLSearchParams(url.split('?')[1]);
    if (url.startsWith('/documents?') && query.get('projectId') === '7') return Promise.resolve(page(rows));
    if (url.startsWith('/documents?') && query.get('projectId') === 'none') return Promise.resolve(page([free]));
    return Promise.resolve([]);
  });
  const show = (over: Partial<typeof project> = {}) => renderWithQuery(<MemoryRouter><ProjectSalesDocuments project={{ ...project, ...over }} /></MemoryRouter>);

  it('lists the documents of the project with a link and takes one off it after a question', async () => {
    server([linked]);
    show();
    const link = await screen.findByRole('link', { name: 'فاکتور ۱۰۰۱' });
    expect(link.getAttribute('href')).toBe('/invoices?search=1001');
    expect(fetchJson.mock.calls[0][0]).toContain('types=invoice%2Cproforma');
    confirmAction.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'جدا کردن فاکتور ۱۰۰۱ از پروژه' }));
    await waitFor(() => expect(confirmAction).toHaveBeenCalledTimes(1));
    expect(sentTo('/documents/9/project')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'جدا کردن فاکتور ۱۰۰۱ از پروژه' }));
    await waitFor(() => expect(sentTo('/documents/9/project')).toEqual([{ projectId: null, version: 3 }]));
  });

  it('offers the documents without a project from the project\'s customer on and puts one on the project', async () => {
    server([]);
    show();
    expect(await screen.findByText(/هنوز فاکتوری به این پروژه وصل نیست/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'وصل کردن فاکتور' }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText('جست‌وجوی فاکتور') as HTMLInputElement).value).toBe('گالری');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'وصل کردن پیش‌فاکتور ۵۵' }));
    await waitFor(() => expect(sentTo('/documents/12/project')).toEqual([{ projectId: 7, version: 1 }]));
    const asked = fetchJson.mock.calls.map(([u]) => String(u)).find(u => u.includes('projectId=none'));
    expect(new URLSearchParams(asked?.split('?')[1]).get('search')).toBe('گالری');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('an invoice put on the project is not offered again before the list is read, and the pager keeps its rows meanwhile', async () => {
    const many = Array.from({ length: 8 }, (_, i): InvoiceListDocument => ({ ...free, id: 20 + i, ref_number: String(60 + i) }));
    const waiting: Array<(value: unknown) => void> = [];
    let hold = false;
    fetchJson.mockImplementation((url: string, init?: Init) => {
      if (init?.method === 'PUT') { hold = true; return Promise.resolve({ success: true }); }
      const query = new URLSearchParams(url.split('?')[1]);
      if (query.get('projectId') !== 'none') return Promise.resolve(page([]));
      if (query.get('page') === '2' || hold) return new Promise(resolve => { waiting.push(resolve); });
      return Promise.resolve({ data: many, total: 9, page: 1, totalPages: 2 });
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'وصل کردن فاکتور' }));
    const dialog = await screen.findByRole('dialog');
    const attach = () => within(dialog).getByRole('button', { name: 'وصل کردن پیش‌فاکتور ۶۰' }) as HTMLButtonElement;
    await waitFor(() => expect(attach()).toBeTruthy());
    fireEvent.click(within(dialog).getByRole('button', { name: 'صفحه بعد' }));
    await waitFor(() => expect(waiting).toHaveLength(1));
    expect(attach()).toBeTruthy();
    expect(within(dialog).getByText(/از ۹ مورد/)).toBeTruthy();
    waiting[0]({ data: [{ ...free, id: 40, ref_number: '70' }], total: 9, page: 2, totalPages: 2 });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'وصل کردن پیش‌فاکتور ۷۰' }));
    await waitFor(() => expect(waiting).toHaveLength(2));
    expect((within(dialog).getByRole('button', { name: 'وصل کردن پیش‌فاکتور ۷۰' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('an emptied page opens again once an invoice is put back on it', async () => {
    const onProject = new Set([99]);
    const extra: InvoiceListDocument = { ...linked, id: 99, ref_number: '99' };
    fetchJson.mockImplementation((url: string, init?: Init) => {
      if (init?.method === 'PUT') {
        if ((JSON.parse(String(init.body)) as { projectId: number | null }).projectId) onProject.add(99); else onProject.delete(99);
        return Promise.resolve({ success: true });
      }
      const query = new URLSearchParams(url.split('?')[1]);
      if (query.get('projectId') === 'none') return Promise.resolve(page(onProject.has(99) ? [] : [extra]));
      const second = query.get('page') === '2';
      return Promise.resolve({ data: second ? (onProject.has(99) ? [extra] : []) : [linked], total: 10 + onProject.size, totalPages: 1 + onProject.size });
    });
    show();
    await screen.findByRole('link', { name: 'فاکتور ۱۰۰۱' });
    fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));
    fireEvent.click(await screen.findByRole('button', { name: 'جدا کردن فاکتور ۹۹ از پروژه' }));
    await screen.findByRole('link', { name: 'فاکتور ۱۰۰۱' });
    fireEvent.click(screen.getByRole('button', { name: 'وصل کردن فاکتور' }));
    fireEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'وصل کردن فاکتور ۹۹' }));
    const next = await screen.findByRole('button', { name: 'صفحه بعد' }) as HTMLButtonElement;
    await waitFor(() => expect(next.disabled).toBe(false));
    fireEvent.click(next);
    expect(await screen.findByRole('link', { name: 'فاکتور ۹۹' })).toBeTruthy();
  });

  it('goes back a page when the last row of the last page has left the project', async () => {
    let left = false;
    fetchJson.mockImplementation((url: string, init?: Init) => {
      if (init?.method === 'PUT') { left = true; return Promise.reject(Object.assign(new Error(CONFLICT_TEXT), { code: 'OCC_CONFLICT' })); }
      const second = new URLSearchParams(url.split('?')[1]).get('page') === '2';
      const total = left ? 10 : 11;
      return Promise.resolve({ data: second ? (left ? [] : [{ ...linked, id: 30, ref_number: '99' }]) : [linked], total, totalPages: left ? 1 : 2 });
    });
    show();
    await screen.findByRole('link', { name: 'فاکتور ۱۰۰۱' });
    fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));
    fireEvent.click(await screen.findByRole('button', { name: 'جدا کردن فاکتور ۹۹ از پروژه' }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'فاکتور ۱۰۰۱' })).toBeTruthy());
    expect(screen.queryByText(/هنوز فاکتوری به این پروژه وصل نیست/)).toBeNull();
    expect(screen.queryByText(/نمایش/)).toBeNull();
  });

  it('a cancelled project offers no new invoice, a reader only reads and a user without documents asks nothing', async () => {
    server([linked]);
    show({ status: 'cancelled' });
    expect(await screen.findByRole('button', { name: /جدا کردن/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'وصل کردن فاکتور' })).toBeNull();
    cleanup();
    server([]);
    show({ status: 'cancelled' });
    expect(await screen.findByText(/این پروژه لغو شده است و فاکتور تازه‌ای نمی‌گیرد/)).toBeTruthy();
    cleanup();
    server([linked]);
    permissions = ['documents.view'];
    show();
    expect(await screen.findByRole('link', { name: 'فاکتور ۱۰۰۱' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    permissions = ['projects.view'];
    fetchJson.mockClear();
    show();
    expect(screen.queryByText(/فاکتورهای فروش این پروژه/)).toBeNull();
    expect(fetchJson).not.toHaveBeenCalled();
  });
});
