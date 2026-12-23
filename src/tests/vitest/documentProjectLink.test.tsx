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

import { toast } from 'react-hot-toast';
import { InvoiceDetailsProject } from '../../components/invoices/list/InvoiceDetailsProject';
import { ProjectSalesDocuments } from '../../components/project/workspace/ProjectSalesDocuments';
import { projectLabelOf, takesProjectLink } from '../../lib/documents/documentProject';
import { invoiceFormFromDocument, invoiceProjectOf, type InvoiceDocumentDetails } from '../../lib/invoices/invoiceForm';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';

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
    expect(projectLabelOf({ title: ' ست نامزدی ', projectCode: 'PRJ-4' })).toBe('ست نامزدی (PRJ-۴)');
    expect(projectLabelOf({ title: '', projectCode: 'PRJ-4' })).toBe('PRJ-۴');
    expect(projectLabelOf({ title: 'ست نامزدی', projectCode: null })).toBe('ست نامزدی');
    expect(['invoice', 'proforma', 'remittance', 'receipt', 'return', undefined].map(takesProjectLink)).toEqual([true, true, false, false, false, false]);
  });

  it('opens on the form from the document, and a saved draft of before the field has none', () => {
    const doc = { id: 5, type: 'proforma', status: 'proforma', items: [], projectId: 4, projectTitle: 'ست نامزدی', projectCode: 'PRJ-4' } as unknown as InvoiceDocumentDetails;
    expect(invoiceFormFromDocument(doc).project).toEqual({ id: 4, label: 'ست نامزدی (PRJ-۴)' });
    expect(invoiceFormFromDocument({ ...doc, projectId: null }).project).toBeNull();
    expect(invoiceProjectOf(undefined)).toBeNull();
    expect(invoiceProjectOf({ id: 'x' })).toBeNull();
    expect(invoiceProjectOf({ id: 4, label: 'ست' })).toEqual({ id: 4, label: 'ست' });
  });
});

function DetailsHost({ doc }: { doc: InvoiceListDocument }) {
  const [shown, setShown] = useState(doc);
  return <InvoiceDetailsProject doc={shown} onReloaded={setShown} />;
}

describe('the project row of the details window', () => {
  const server = (after: Partial<InvoiceListDocument>, answer: () => Promise<unknown> = () => Promise.resolve({ success: true, projectId: 4, version: 4 })) => fetchJson.mockImplementation((url: string, init?: Init) => {
    if (url.startsWith('/projects/options')) return Promise.resolve({ success: true, data: picks });
    if (url === '/documents/9/project' && init?.method === 'PUT') return answer();
    if (url === '/documents/9') return Promise.resolve({ ...invoice, ...after });
    return Promise.resolve([]);
  });

  it('puts a final invoice on an open project over the version it shows, and shows the project it read again', async () => {
    server({ projectId: 4, projectTitle: 'ست نامزدی', projectCode: 'PRJ-4', version: 4 });
    renderWithQuery(<DetailsHost doc={invoice} />);
    fireEvent.click(screen.getByRole('button', { name: 'انتخاب پروژه' }));
    expect((screen.getByRole('button', { name: 'ذخیره' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'پروژهٔ این فروش' }));
    const cancelled = await screen.findByRole('option', { name: /سفارش کهنه/ });
    expect(cancelled.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('option', { name: /ست نامزدی/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(screen.getByText('ست نامزدی (PRJ-۴)')).toBeTruthy());
    expect(sentTo('/documents/9/project')).toEqual([{ projectId: 4, version: 3 }]);
    expect(screen.getByRole('button', { name: 'تغییر پروژه' })).toBeTruthy();
  });

  it('after a colleague\'s change it says so and reads the document again', async () => {
    server({ projectId: 5, projectTitle: 'سفارش کهنه', projectCode: 'PRJ-5', version: 7 }, () => Promise.reject(Object.assign(new Error('سند تغییر کرده است'), { code: 'OCC_CONFLICT' })));
    renderWithQuery(<DetailsHost doc={{ ...invoice, projectId: 4, projectTitle: 'ست نامزدی', projectCode: 'PRJ-4' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'تغییر پروژه' }));
    fireEvent.click(screen.getByRole('button', { name: 'پروژهٔ این فروش' }));
    fireEvent.click(await screen.findByRole('option', { name: /بی پروژه/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ذخیره' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('سند تغییر کرده است'));
    expect(sentTo('/documents/9/project')).toEqual([{ projectId: null, version: 3 }]);
    fireEvent.click(screen.getByRole('button', { name: 'انصراف' }));
    await waitFor(() => expect(screen.getByText('سفارش کهنه (PRJ-۵)')).toBeTruthy());
  });

  it('a reader sees the project without a button, and nothing on a document without one or a stock document', () => {
    permissions = ['documents.view'];
    const named = { ...invoice, projectId: 4, projectTitle: 'ست نامزدی', projectCode: 'PRJ-4' };
    renderWithQuery(<InvoiceDetailsProject doc={named} onReloaded={() => undefined} />);
    expect(screen.getByText('ست نامزدی (PRJ-۴)')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    renderWithQuery(<InvoiceDetailsProject doc={invoice} onReloaded={() => undefined} />);
    expect(screen.queryByText('پروژه:')).toBeNull();
    cleanup();
    permissions = ['documents.view', 'documents.edit'];
    renderWithQuery(<InvoiceDetailsProject doc={{ ...named, type: 'remittance' }} onReloaded={() => undefined} />);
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

  it('a cancelled project offers no new invoice, a reader only reads and a user without documents asks nothing', async () => {
    server([linked]);
    show({ status: 'cancelled' });
    expect(await screen.findByRole('button', { name: /جدا کردن/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'وصل کردن فاکتور' })).toBeNull();
    cleanup();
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
