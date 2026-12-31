import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';

/** v12 evaluation: the open proforma of a lost sales file, the document of a sales file in its window, and «معتبر تا» */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args), isAbortError: () => false }));
const held = { keys: null as string[] | null };
const holds = (key: string) => held.keys === null || held.keys.includes(key);
vi.mock('../../contexts/AuthContext', () => ({
  useHasPermission: (key: string) => holds(key), useHasAnyPermission: (keys: readonly string[]) => keys.some(holds), useAuth: () => ({ user: null }),
}));
vi.mock('../../components/ConfirmDialogHost', () => ({ confirmAction: () => Promise.resolve(true) }));
vi.mock('../../components/workflow/WorkflowStepperWidget', () => ({ WorkflowStepperWidget: () => null }));

import CRMPage from '../../pages/CRMPage';
import CreateInvoicePage from '../../pages/CreateInvoicePage';
import { OpenProformasPanel } from '../../components/invoices/create/OpenProformasPanel';
import { LostReasonDialog } from '../../components/crm/LostReasonFields';
import InvoicePrintView from '../../components/InvoicePrintView';
import {
  defaultValidUntil, isProformaExpired, proformaExpiredLink, proformaExpiredNotice, proformaExpiryWindow, takesValidUntil, validUntilError,
} from '../../lib/documents/proformaValidity';
import { messengerLinkPath, messengerNotificationText } from '../../lib/notifications/notificationCategories';
import { isDefaultSettingValue, proformaValidDaysError, readProformaValidDays } from '../../lib/settings/settingValues';
import type { User } from '../../types';
import { READ_OK } from './helpers/readStates';

const sent: { url: string; method: string; body: Record<string, unknown> }[] = [];
const proforma = { id: 70, refNumber: 'PF-70', type: 'invoice', status: 'proforma', date: '2026-10-01 10:00:00', validUntil: '2026-10-05', currency: 'EUR', payable: 12.345, version: 4, canCancel: true };
const lead = {
  id: 31, version: 2, title: 'سفارش میز', customerName: 'خریدار', phone: '', stage: 'proposal', status: 'active', estimatedValue: 0, currency: 'IRR',
  probability: 50, assignedTo: '', hasProforma: 1, proformaId: 70,
};

function serve(extra: (url: string) => unknown = () => undefined) {
  fetchJson.mockImplementation((url: string, init?: { method?: string; body?: string }) => {
    if (init?.method && init.method !== 'GET') sent.push({ url, method: init.method, body: JSON.parse(init.body ?? '{}') as Record<string, unknown> });
    const own = extra(url);
    if (own !== undefined) return Promise.resolve(own);
    if (url === '/crm/leads/31') return Promise.resolve({ ...lead, document: proforma, activities: [] });
    if (url.startsWith('/crm/leads')) return Promise.resolve([lead]);
    if (url.startsWith('/crm/stats')) return Promise.resolve({});
    return Promise.resolve([]);
  });
}

function Landed() {
  const { pathname, search, state } = useLocation();
  return <p data-testid="landed">{`${pathname}${search} ${JSON.stringify(state)}`}</p>;
}

const wrap = (node: ReactNode, at = '/') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[at]}>{node}</MemoryRouter>
  </QueryClientProvider>,
);
const openFile = async () => {
  wrap(<Routes><Route path="/crm" element={<CRMPage user={{ id: 1, username: 'sales' }} />} /><Route path="*" element={<Landed />} /></Routes>, '/crm?leadId=31');
  return screen.findByRole('region', { name: 'سند فروش این پرونده' });
};

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  sent.length = 0;
  held.keys = null;
});

describe('the proforma of a sales file in its window', () => {
  it('shows number, status, unrounded amount and the passed validity, and opens it for reading and editing', async () => {
    serve();
    const card = await openFile();
    for (const said of ['PF-۷۰', 'در انتظار تأیید', '۱۲٫۳۴۵', 'اعتبار گذشته']) expect(card.textContent).toContain(said);
    fireEvent.click(within(card).getByRole('button', { name: 'دیدن' }));
    expect((await screen.findByTestId('landed')).textContent).toContain('/invoices?document=70');
    cleanup();
    fireEvent.click(within(await openFile()).getByRole('button', { name: 'ویرایش' }));
    expect((await screen.findByTestId('landed')).textContent).toContain('/invoices/create {"editDocument":{"id":70,"refNumber":"PF-70"}}');
  });

  it('cancels it with its version; a won file shows its invoice without edit and cancel', async () => {
    serve();
    fireEvent.click(within(await openFile()).getByTitle('کارهای بیشتر این پیش‌فاکتور'));
    fireEvent.click(await screen.findByText('لغو پیش‌فاکتور'));
    await waitFor(() => expect(sent).toEqual([{ url: '/documents/70/cancel-proforma', method: 'POST', body: { version: 4 } }]));
    cleanup();
    serve(url => (url === '/crm/leads/31' ? { ...lead, stage: 'won', document: { ...proforma, status: 'final', canCancel: false }, activities: [] } : undefined));
    const card = await openFile();
    expect(card.textContent).toContain('فاکتور PF-۷۰');
    expect(card.textContent).not.toContain('معتبر تا');
    expect(within(card).queryByRole('button', { name: 'ویرایش' })).toBeNull();
    expect(within(card).queryByTitle('کارهای بیشتر این پیش‌فاکتور')).toBeNull();
    expect(within(card).getByRole('button', { name: 'چاپ' })).toBeTruthy();
  });
});

describe('a sales file that is lost with its proforma open', () => {
  const dialog = (hasOpenProforma: boolean) => {
    const answers: unknown[] = [];
    wrap(<LostReasonDialog leadTitle="سفارش میز" hasOpenProforma={hasOpenProforma} onCancel={() => undefined} onConfirm={answer => { answers.push(answer); }} />);
    fireEvent.click(screen.getByLabelText('قیمت'));
    return { answers, submit: () => fireEvent.click(screen.getByRole('button', { name: /ثبت «از دست رفته»/ })) };
  };

  it('asks what becomes of it: cancel unless the seller keeps it; nothing is asked without a proforma', async () => {
    const first = dialog(true);
    first.submit();
    await waitFor(() => expect(first.answers).toEqual([{ lostReason: 'price', lostReasonNote: '', proformaDecision: 'cancel' }]));
    cleanup();
    const kept = dialog(true);
    fireEvent.click(screen.getByLabelText(/پیش‌فاکتور بماند/));
    kept.submit();
    await waitFor(() => expect(kept.answers).toEqual([{ lostReason: 'price', lostReasonNote: '', proformaDecision: 'keep' }]));
    cleanup();
    const none = dialog(false);
    expect(screen.queryByTestId('lost-lead-proforma')).toBeNull();
    none.submit();
    await waitFor(() => expect(none.answers).toEqual([{ lostReason: 'price', lostReasonNote: '' }]));
  });

  it('a user who may not cancel is told that it stays, and that is what is sent', async () => {
    held.keys = ['crm.view', 'crm.manage'];
    const { answers, submit } = dialog(true);
    expect(screen.getByTestId('lost-lead-proforma').textContent).toContain('باز می‌ماند');
    submit();
    await waitFor(() => expect(answers).toEqual([{ lostReason: 'price', lostReasonNote: '', proformaDecision: 'keep' }]));
  });
});

describe('the open proformas of the sales form', () => {
  it('a seller cancels what they recorded, not a colleague\'s', () => {
    held.keys = ['documents.create'];
    const row = { type: 'invoice', status: 'proforma', date: '2026-10-08', buyer_name: 'خریدار', version: 1 };
    wrap(<OpenProformasPanel read={READ_OK} proformas={[{ ...row, id: 7, ref_number: 'P-7', createdById: 5 }, { ...row, id: 8, ref_number: 'P-8', createdById: 6 }]}
      total={2} page={1} onPageChange={() => undefined} editingDocId={null} currentUserId={5} onPrint={() => undefined} onEdit={() => undefined} onWorkflowStateChange={() => undefined} />);
    expect(screen.getAllByTitle('کارهای بیشتر این پیش‌فاکتور')).toHaveLength(1);
    held.keys = ['documents.delete'];
    cleanup();
    wrap(<OpenProformasPanel read={READ_OK} proformas={[{ ...row, id: 8, ref_number: 'P-8', createdById: 6 }]}
      total={1} page={1} onPageChange={() => undefined} editingDocId={null} currentUserId={5} onPrint={() => undefined} onEdit={() => undefined} onWorkflowStateChange={() => undefined} />);
    expect(screen.getAllByTitle('کارهای بیشتر این پیش‌فاکتور')).toHaveLength(1);
  });
});

describe('the last valid day of a proforma', () => {
  it('holds through its last day; only an open sales proforma takes one, never before its own day', () => {
    const doc = { type: 'invoice', status: 'proforma', validUntil: '2026-10-05' };
    expect([isProformaExpired(doc, '2026-10-05'), isProformaExpired(doc, '2026-10-06')]).toEqual([false, true]);
    expect(isProformaExpired({ ...doc, status: 'final' }, '2026-10-06')).toBe(false);
    expect(isProformaExpired({ ...doc, validUntil: null }, '2030-01-01')).toBe(false);
    expect([takesValidUntil('invoice', 'draft'), takesValidUntil('invoice', 'final'), takesValidUntil('receipt', 'proforma')]).toEqual([true, false, false]);
    expect(validUntilError('2026-10-05', '2026-10-05 10:00:00')).toBeNull();
    expect(validUntilError('2026-10-04', '2026-10-05 10:00:00')).toContain('پیش از تاریخ');
    expect(validUntilError('1405-99', '2026-10-05')).toContain('بنویسید');
  });

  it('the setting is empty by default, and the form proposes a day only when it is set', () => {
    expect([readProformaValidDays(''), readProformaValidDays(undefined), readProformaValidDays('۱۰'), readProformaValidDays('0'), readProformaValidDays('366')]).toEqual([null, null, 10, undefined, undefined]);
    expect(proformaValidDaysError('')).toBeNull();
    expect(proformaValidDaysError('1.5')).toContain('از ۱ تا ۳۶۵ روز');
    expect([isDefaultSettingValue('proforma_valid_days', ''), isDefaultSettingValue('proforma_valid_days', '7')]).toEqual([true, false]);
    expect([defaultValidUntil('2026-10-28', 10), defaultValidUntil('2026-10-28', null)]).toEqual(['2026-11-07', '']);
  });

  it('the notice names the number and the day only, and the messenger neither', () => {
    const notice = proformaExpiredNotice({ refNumber: '70', validUntil: '2026-10-05' });
    expect(notice.message).toContain('شمارهٔ ۷۰ تا ۱۴۰۵/۰۷/۱۳');
    expect(messengerNotificationText({ recipientName: 'x', category: 'proforma_expired', ...notice })).not.toMatch(/۷۰|۱۴۰۵/);
    expect(messengerLinkPath('proforma_expired', proformaExpiredLink(70, '2026-10-05'))).toBe('/invoices');
    expect(proformaExpiryWindow('2026-10-10')).toEqual({ from: '2026-10-03', to: '2026-10-09' });
  });

  it('is printed on a proforma, not on its invoice', () => {
    fetchJson.mockResolvedValue([]);
    const doc = { id: 1, type: 'invoice', status: 'proforma', ref_number: 'P-1', date: '2026-10-01', validUntil: '2026-10-05', items: [] };
    wrap(<InvoicePrintView printedDoc={doc} />);
    expect(screen.getByText(/معتبر تا/)).toBeTruthy();
    cleanup();
    wrap(<InvoicePrintView printedDoc={{ ...doc, status: 'final' }} />);
    expect(screen.queryByText(/معتبر تا/)).toBeNull();
  });

  const seller: User = { id: 5, username: 'seller', full_name: 'فروشنده', role: 'sales' };
  const formServer = (days: string) => serve(url => {
    if (url === '/warehouses') return [{ id: 1, name: 'انبار مرکزی', code: 'WH1', is_active: 1 }];
    if (url === '/settings') return days ? [{ key: 'proforma_valid_days', value: days }] : [];
    if (url === '/documents/70') {
      return { id: 70, type: 'invoice', status: 'proforma', ref_number: 'PF-70', version: 4, date: '2026-10-01 10:00:00', validUntil: null, buyer_name: 'خریدار', partyId: 3, items: [{ itemId: 1, quantity: 1, unit_price: 5 }] };
    }
    return undefined;
  });

  it('a new proforma proposes the day of the setting, and nothing while the setting is empty', async () => {
    held.keys = ['documents.create', 'documents.edit'];
    formServer('10');
    wrap(<CreateInvoicePage user={seller} />, '/invoices/create');
    await waitFor(() => expect((screen.getByLabelText(/معتبر تا \(اختیاری\)/) as HTMLInputElement).value).toMatch(/^[۰-۹]{4}\/[۰-۹]{2}\/[۰-۹]{2}$/));
    cleanup();
    formServer('');
    wrap(<CreateInvoicePage user={seller} />, '/invoices/create');
    expect((await screen.findByLabelText(/معتبر تا \(اختیاری\)/) as HTMLInputElement).value).toBe('');
  });

  it('a proforma opened from its sales file is edited, and one without an end keeps none', async () => {
    held.keys = ['documents.create', 'documents.edit'];
    formServer('10');
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[{ pathname: '/invoices/create', state: { editDocument: { id: 70, refNumber: 'PF-70' } } }]}><CreateInvoicePage user={seller} /></MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect((screen.getByLabelText('شماره سند') as HTMLInputElement).value).toBe('PF-70'));
    expect((screen.getByLabelText(/معتبر تا \(اختیاری\)/) as HTMLInputElement).value).toBe('');
  });
});
