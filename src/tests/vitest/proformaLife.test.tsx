import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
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
import { useCRMData } from '../../hooks/useCRMData';
import { QUERY_KEYS } from '../../lib/queryKeys';
import InvoicesListPage from '../../pages/InvoicesListPage';
import { SearchProvider } from '../../SearchContext';
import CreateInvoicePage from '../../pages/CreateInvoicePage';
import { OpenProformasPanel } from '../../components/invoices/create/OpenProformasPanel';
import { LostReasonDialog } from '../../components/crm/LostReasonFields';
import InvoicePrintView from '../../components/InvoicePrintView';
import {
  defaultValidUntil, isProformaExpired, proformaExpiredLink, proformaExpiredNotice, takesValidUntil, validUntilError,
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

  it('its link opens it on the list, which every navigation opens anew', async () => {
    serve(url => (url === '/documents/70' ? { ...proforma, ref_number: 'PF-70', items: [] } : undefined));
    window.history.replaceState(null, '', '/invoices?document=70');
    const KeyedList = () => <InvoicesListPage key={useLocation().key} />;
    wrap(<SearchProvider><Routes><Route path="/invoices" element={<KeyedList />} /></Routes></SearchProvider>, '/invoices?document=70');
    expect(await screen.findByRole('region', { name: 'معتبر تا' })).toBeTruthy();
    await act(() => new Promise(resolve => { setTimeout(resolve, 50); }));
    expect(screen.queryByRole('region', { name: 'معتبر تا' })).toBeTruthy();
    expect(window.location.search).toBe('');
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
    wrap(<LostReasonDialog leadId={31} leadTitle="سفارش میز" hasOpenProforma={hasOpenProforma} onCancel={() => undefined} onConfirm={answer => { answers.push(answer); }} />);
    fireEvent.click(screen.getByLabelText('قیمت'));
    return { answers, submit: () => fireEvent.click(screen.getByRole('button', { name: /ثبت «از دست رفته»/ })) };
  };

  it('asks what becomes of it: cancel unless the seller keeps it; nothing is asked without a proforma', async () => {
    serve();
    const first = dialog(true);
    await waitFor(() => expect((screen.getByLabelText(/پیش‌فاکتور هم لغو شود/) as HTMLInputElement).checked).toBe(true));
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

  it('a colleague\'s proforma, which the user may not cancel, stays: the window says so and sends that', async () => {
    serve(url => (url === '/crm/leads/31' ? { ...lead, document: { ...proforma, canCancel: false }, activities: [] } : undefined));
    const { answers, submit } = dialog(true);
    await waitFor(() => expect(screen.getByTestId('lost-lead-proforma').textContent).toContain('این پرونده باز می‌ماند'));
    submit();
    await waitFor(() => expect(answers).toEqual([{ lostReason: 'price', lostReasonNote: '', proformaDecision: 'keep' }]));
  });

  it('nothing is asked when its document is an invoice or gone; one past its day is not said to hold goods', async () => {
    for (const now of [{ document: { ...proforma, status: 'final', canCancel: false } }, { document: null, hasProforma: 0, proformaId: null }]) {
      serve(url => (url === '/crm/leads/31' ? { ...lead, ...now, activities: [] } : undefined));
      const { answers, submit } = dialog(true);
      await waitFor(() => expect(screen.queryByTestId('lost-lead-proforma')).toBeNull());
      submit();
      await waitFor(() => expect(answers).toEqual([{ lostReason: 'price', lostReasonNote: '' }]));
      cleanup();
    }
    serve(url => (url === '/crm/leads/31' ? { ...lead, document: { ...proforma, canCancel: false }, activities: [] } : undefined));
    dialog(true);
    await waitFor(() => expect(screen.getByTestId('lost-lead-proforma').textContent).toContain('کالایی برای آن رزرو نیست'));
  });

  it('a user who may not read documents is told that the proforma stays, without a word on its goods, and sends that', async () => {
    serve(url => (url === '/crm/leads/31' ? { ...lead, document: null, activities: [] } : undefined));
    const { answers, submit } = dialog(true);
    await waitFor(() => expect(screen.getByTestId('lost-lead-proforma').textContent).toContain('این پرونده باز می‌ماند'));
    expect(screen.getByTestId('lost-lead-proforma').textContent).not.toContain('رزرو');
    submit();
    await waitFor(() => expect(answers).toEqual([{ lostReason: 'price', lostReasonNote: '', proformaDecision: 'keep' }]));
  });

  it('an answer that could not be read leaves both choices open and sends none of them by itself', async () => {
    fetchJson.mockRejectedValue(new Error('offline'));
    const { answers, submit } = dialog(true);
    submit();
    expect(answers).toEqual([]);
    fireEvent.click(screen.getByLabelText(/پیش‌فاکتور بماند/));
    submit();
    await waitFor(() => expect(answers).toEqual([{ lostReason: 'price', lostReasonNote: '', proformaDecision: 'keep' }]));
  });
});

describe('what the other screens read again after a lost file', () => {
  it('documents, items and approvals are read again when its proforma was cancelled, and not when it was kept', async () => {
    serve();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useCRMData({ id: 1, username: 'sales' } as User), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>,
    });
    const keys = [QUERY_KEYS.documents.all, QUERY_KEYS.items.all, QUERY_KEYS.workflow.all];
    const stale = () => keys.map(key => client.getQueryState([...key, 'open screen'])?.isInvalidated);
    const close = async (proformaDecision: 'cancel' | 'keep') => {
      for (const key of keys) client.setQueryData([...key, 'open screen'], []);
      await act(() => result.current.handleStageChange(31, 'lost', { lostReason: 'price', lostReasonNote: '', proformaDecision }));
      return stale();
    };
    expect(await close('keep')).toEqual([false, false, false]);
    expect(await close('cancel')).toEqual([true, true, true]);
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
    expect([defaultValidUntil('2026-10-28', 10, '2026-10-28'), defaultValidUntil('2026-10-28', null, '2026-10-28')]).toEqual(['2026-11-07', '']);
    // a proforma dated in the past never starts with a day that has passed
    expect(defaultValidUntil('2026-10-01', 5, '2026-10-28')).toBe('2026-11-02');
  });

  it('the notice names the number and the day only, and the messenger neither', () => {
    const notice = proformaExpiredNotice({ refNumber: '70', validUntil: '2026-10-05' });
    expect(notice.message).toContain('شمارهٔ ۷۰ تا ۱۴۰۵/۰۷/۱۳');
    expect(messengerNotificationText({ recipientName: 'x', category: 'proforma_expired', ...notice })).not.toMatch(/۷۰|۱۴۰۵/);
    expect(messengerLinkPath('proforma_expired', proformaExpiredLink(70, '2026-10-05'))).toBe('/invoices');
    expect(proformaExpiredLink(70, '2026-10-05', 31)).toBe('/crm?leadId=31&document=70&until=2026-10-05');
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
