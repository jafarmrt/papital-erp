import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

/**
 * v12 evaluation, the sales page: the cards follow the page's search conditions, the phones of a file can be called, the
 * chance follows the stage, a new file asks its next follow-up, an open file that nobody follows has a mark, and goods
 * picked in the stock tab go to the proforma with the sale price of the file's currency.
 */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
const may = { price: true };
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: () => true, useHasAnyPermission: () => may.price, useAuth: () => ({ user: null }) }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});

import { toast } from 'react-hot-toast';
import CRMPage from '../../pages/CRMPage';
import { CRMLeadModal } from '../../components/crm/CRMLeadModal';
import { CRMStatsCards } from '../../components/crm/CRMStatsCards';
import { LeadMarks } from '../../components/crm/LeadMarks';
import { LeadPhones } from '../../components/crm/LeadPhones';
import { leadAmount } from '../../lib/crm/leadAmount';
import { sumByCurrency } from '../../lib/crm/leadCurrencyTotals';
import { leadMarks } from '../../lib/crm/leadFollowup';
import { newLeadForm } from '../../lib/crm/leadForm';
import { pickedInvoiceLines, withLeadPick, type LeadPick } from '../../lib/crm/leadPicks';
import { leadProbability, probabilityAfterMove } from '../../lib/crm/leadStageProbability';
import type { CRMLead, Item } from '../../types';

const TODAY = '2027-01-10';
const lead = { id: 31, version: 1, title: 'سفارش گردنبند', customerName: 'سارا', company: '', phone: '', contactPhones: '09120000001، 02100000002', stage: 'lead', status: 'active', customerId: 5, estimatedValue: 10, currency: 'USD', probability: 10, assignedTo: '' };
const ring: Item = { id: 3, type: 'product', code: 'P-3', name: 'انگشتر فیروزه', unit: 'عدد', current_stock: 5, stocks: { WH1: 5 } } as unknown as Item;
const beads: Item = { ...ring, id: 4, type: 'raw_material', code: 'RM-4', name: 'مهره فیروزه' } as Item;
const PRICES = {
  strategies: ['تکی', 'عمده'],
  prices: { 3: [{ title: 'تکی', price: 45.5, currency: 'USD' }, { title: 'عمده', price: 900_000, currency: 'IRR' }] },
};

function server(overrides: (url: string, init?: { method?: string; body?: string }) => unknown = () => undefined) {
  fetchJson.mockImplementation((url: string, init?: { method?: string; body?: string }) => {
    const own = overrides(url, init);
    if (own !== undefined) return Promise.resolve(own);
    if (url.endsWith('/convert-to-customer')) return Promise.resolve({ lead, customerCreated: false, customer: { id: 5, name: 'سارا', phone: '', contacts: [], notes: '' } });
    if (url.startsWith('/crm/leads/31')) return Promise.resolve({ ...lead, activities: [], attachments: [] });
    if (url.startsWith('/crm/leads')) return Promise.resolve([lead]);
    if (url.startsWith('/crm/stats')) return Promise.resolve({ filtered: url.includes('?'), activeLeadsCount: url.includes('stage=won') ? 7 : 2, pipelineByCurrency: [], pendingFollowupsScope: 'all' });
    if (url === '/warehouses') return Promise.resolve([{ id: 1, code: 'WH1', name: 'مرکزی', is_active: 1 }]);
    if (url.startsWith('/items/options')) {
      if (url.includes('ids=')) return Promise.resolve({ data: [{ ...ring, reserved_stock: 2 }] });
      return Promise.resolve({ data: url.includes('type=raw_material') ? [beads] : [ring] });
    }
    if (url.startsWith('/items/prices/for-items')) return Promise.resolve(PRICES);
    return Promise.resolve([]);
  });
}

interface SentState { crmLeadId: number; currency: string; lines?: Array<{ item: { id: number; reserved_stock?: number }; quantity: number; unitPrice: number }> }
let sent: SentState | null = null;
function Proforma() {
  sent = useLocation().state as SentState;
  return <p>proforma form</p>;
}

const openPage = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={['/crm']}>
      <Routes>
        <Route path="/crm" element={<CRMPage user={{ id: 1, username: 'sales' }} />} />
        <Route path="/invoices/create" element={<Proforma />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>,
);
const openDrawer = async () => {
  openPage();
  fireEvent.click(await screen.findByRole('button', { name: lead.title }));
  return screen.findByRole('dialog');
};

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  vi.mocked(toast).mockReset();
  vi.mocked(toast.error).mockReset();
  may.price = true;
  sent = null;
});

describe('the cards above the sales files', () => {
  it('read the figures of the search conditions of the page, and say so', async () => {
    server();
    openPage();
    expect(await screen.findByText('۲ مورد')).toBeTruthy();
    expect(screen.queryByText(/این چهار عدد فقط/)).toBeNull();
    fireEvent.change(screen.getByLabelText('مرحله فروش'), { target: { value: 'won' } });
    expect(await screen.findByText('۷ مورد')).toBeTruthy();
    expect(screen.getByText(/این چهار عدد فقط/)).toBeTruthy();
    expect(screen.getByText('پیگیری امروز و معوق این پرونده‌ها')).toBeTruthy();
    expect(fetchJson.mock.calls.map(([url]) => String(url))).toContain('/crm/stats?stage=won');
  });

  it('give the value of the funnel a whole row until the screen is wide', () => {
    render(<CRMStatsCards stats={{ pipelineByCurrency: [{ currency: 'IRR', count: 1, value: 123_456_789_000 }] }} known onOpenLeadModal={() => undefined} />);
    const card = screen.getByText('ارزش کل قیف فروش').parentElement?.parentElement;
    expect(card?.className).toContain('col-span-2');
    expect(card?.className).toContain('xl:col-span-1');
    expect(card?.className).toContain('min-w-0');
  });
});

describe('the phones of a sales file', () => {
  it('are each called or written to, those of the party when the file has none', async () => {
    server();
    const drawer = await openDrawer();
    const calls = within(drawer).getAllByRole('link', { name: 'تماس' }).map(a => a.getAttribute('href'));
    expect(calls).toEqual(['tel:09120000001', 'tel:02100000002']);
    expect(within(drawer).getAllByRole('link', { name: 'واتس‌اپ' })[0].getAttribute('href')).toContain('989120000001');
  });

  it('is a dash without any number', () => {
    const { container } = render(<LeadPhones phones="" />);
    expect(container.textContent).toBe('-');
  });
});

describe('the chance and the amount of a sales file', () => {
  it('follow the stage, and leave a typed number while the file is open', () => {
    expect([probabilityAfterMove('lead', 'qualified', 10), probabilityAfterMove('lead', 'proposal', 50), probabilityAfterMove('lead', 'proposal', null)]).toEqual([30, 60, 60]);
    expect([probabilityAfterMove('lead', 'proposal', 45), probabilityAfterMove('proposal', 'won', 45), probabilityAfterMove('won', 'proposal', 100), probabilityAfterMove('proposal', 'lost', 0)]).toEqual([45, 100, 60, 0]);
    expect([leadProbability({ stage: 'won', probability: 50 }), leadProbability({ stage: 'lost', probability: 50 }), leadProbability({ stage: 'lead', probability: 0 })]).toEqual([100, 0, 0]);
  });

  it('is the invoice of a won file in its own currency, else the estimate', () => {
    expect(leadAmount({ estimatedValue: 5, currency: 'USD', saleAmount: 900, saleCurrency: 'IRR' })).toEqual({ value: 900, currency: 'IRR', isSale: true });
    expect(leadAmount({ estimatedValue: 5, currency: 'USD', saleAmount: null })).toEqual({ value: 5, currency: 'USD', isSale: false });
    expect(sumByCurrency([{ estimatedValue: 5, currency: 'USD', saleAmount: 0.1, saleCurrency: 'EUR' }, { estimatedValue: 0.2, currency: 'EUR' }])).toEqual([{ currency: 'EUR', count: 2, value: 0.3 }]);
  });
});

describe('the marks of an open sales file', () => {
  const open = { stage: 'lead', status: 'active' };
  it('name a passed follow-up, none at all, and a passed closing day; today is not passed', () => {
    const keys = (extra: object) => leadMarks({ ...open, ...extra }, TODAY).map(m => m.key);
    expect(keys({})).toEqual(['no_followup']);
    expect(keys({ nextFollowUpDate: TODAY, expectedCloseDate: TODAY })).toEqual([]);
    expect(keys({ nextFollowUpDate: '2027-01-09', expectedCloseDate: '2027-01-09' })).toEqual(['followup_overdue', 'close_overdue']);
    expect(keys({ nextFollowUpDate: '2027-01-11', expectedCloseDate: '2027-01-01' })).toEqual(['close_overdue']);
    expect([leadMarks({ stage: 'won', status: 'won' }, TODAY), leadMarks({ stage: 'lost' }, TODAY), leadMarks({ stage: 'lead', status: 'archived' }, TODAY)]).toEqual([[], [], []]);
  });

  it('show on the card of the funnel', async () => {
    server();
    openPage();
    const card = (await screen.findByRole('button', { name: lead.title })).closest('[data-pipeline-lead]') as HTMLElement;
    expect(within(card).getByText('بی پیگیری')).toBeTruthy();
    cleanup();
    const { container } = render(<LeadMarks lead={{ ...lead, stage: 'won' } as CRMLead} todayIso={TODAY} />);
    expect(container.textContent).toBe('');
  });
});

describe('the window of a sales file', () => {
  function Window({ editing = null, saved = { current: null as unknown } }: { editing?: CRMLead | null; saved?: { current: unknown } }) {
    const [form, setForm] = useState<unknown>(() => newLeadForm({ name: 'x', personnelId: null }));
    saved.current = form;
    return (
      <QueryClientProvider client={new QueryClient()}>
        <CRMLeadModal isLeadModalOpen onCloseLeadModal={() => undefined} editingLead={editing} leadForm={form} setLeadForm={setForm} isSavingLead={false} onSaveLead={() => undefined} customersList={[]} personnelList={[]} currentPersonnelId={null} currentLoggedInUser="x" />
      </QueryClientProvider>
    );
  }
  const stage = (value: string) => fireEvent.change(screen.getByLabelText('مرحله قیف فروش'), { target: { value } });
  const chance = () => screen.getByLabelText('احتمال موفقیت (٪)') as HTMLInputElement;

  it('moves the chance with the stage, keeps a typed one, and locks that of a closed file', () => {
    const saved = { current: null as unknown };
    render(<Window saved={saved} />);
    expect(chance().value).toBe('۱۰');
    stage('qualified');
    expect(chance().value).toBe('۳۰');
    fireEvent.change(chance(), { target: { value: '45' } });
    stage('proposal');
    expect(saved.current).toMatchObject({ stage: 'proposal', probability: 45 });
    stage('lost');
    expect(saved.current).toMatchObject({ probability: 0 });
    expect(chance().disabled).toBe(true);
  });

  it('asks the next follow-up of a new open file only, and gives examples of this trade', () => {
    render(<Window />);
    expect(screen.getByLabelText('تاریخ پیگیری بعدی')).toBeTruthy();
    expect(screen.getByLabelText('عنوان کار پیگیری')).toBeTruthy();
    const examples = [...document.querySelectorAll('input')].map(i => i.placeholder).join(' ');
    expect(examples).not.toMatch(/کاشی|ساختمان/);
    stage('lost');
    expect(screen.queryByLabelText('تاریخ پیگیری بعدی')).toBeNull();
    cleanup();
    render(<Window editing={lead as unknown as CRMLead} />);
    expect(screen.queryByLabelText('تاریخ پیگیری بعدی')).toBeNull();
  });

  it('sends the follow-up of a new file, and refuses a task without a day before sending', async () => {
    server();
    openPage();
    fireEvent.click(await screen.findByRole('button', { name: /ایجاد پرونده فروش جدید/ }));
    fireEvent.change(screen.getByLabelText(/عنوان فرصت فروش/), { target: { value: 'سفارش تازه' } });
    fireEvent.change(screen.getByLabelText('عنوان کار پیگیری'), { target: { value: 'تماس' } });
    const posts = () => fetchJson.mock.calls.filter(([url, init]) => url === '/crm/leads' && (init as { method?: string })?.method === 'POST');
    await act(async () => { fireEvent.submit(screen.getByLabelText(/عنوان فرصت فروش/).closest('form') as HTMLFormElement); });
    expect(toast.error).toHaveBeenCalledWith('برای پیگیری بعدی، تاریخ آن را هم انتخاب کنید.');
    expect(posts()).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('عنوان کار پیگیری'), { target: { value: '' } });
    await act(async () => { fireEvent.submit(screen.getByLabelText(/عنوان فرصت فروش/).closest('form') as HTMLFormElement); });
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(JSON.parse((posts()[0][1] as { body: string }).body)).toMatchObject({ stage: 'lead', probability: 10, nextFollowUpDate: '', nextFollowUpTask: '' });
  });
});

describe('goods picked in the stock tab', () => {
  const pick = (extra: Partial<LeadPick> = {}): LeadPick => ({ itemId: 3, code: 'P-3', name: 'a', unit: 'x', quantity: 2, price: 45.5, currency: 'USD', ...extra });

  it('go to the proforma with their quantity and the price of the file currency', async () => {
    server();
    const drawer = await openDrawer();
    fireEvent.click(within(drawer).getByText('استعلام موجودی لحظه‌ای کالاها'));
    expect(await within(drawer).findByText('انگشتر فیروزه')).toBeTruthy();
    expect(within(drawer).queryByText('مهره فیروزه')).toBeNull();
    await waitFor(() => expect(drawer.querySelector('[data-stock-price]')?.textContent).toContain('۴۵٫۵'));
    fireEvent.click(within(drawer).getByRole('button', { name: 'افزودن به پیش‌فاکتور' }));
    expect(toast.error).toHaveBeenCalledWith('تعداد را بنویسید (بیشتر از صفر).');
    fireEvent.change(within(drawer).getByLabelText('تعداد انگشتر فیروزه'), { target: { value: '2' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'افزودن به پیش‌فاکتور' }));
    fireEvent.click(within(drawer).getByRole('button', { name: /صدور پیش‌فاکتور با این ۱ کالا/ }));
    expect(await screen.findByText('proforma form')).toBeTruthy();
    expect(sent).toMatchObject({ crmLeadId: 31, currency: 'USD', lines: [{ item: { id: 3, reserved_stock: 2 }, quantity: 2, unitPrice: 45.5, discount: 0 }] });
  });

  it('say that they have no price when the picked list is of another currency, and go without one', async () => {
    server();
    const drawer = await openDrawer();
    fireEvent.click(within(drawer).getByText('استعلام موجودی لحظه‌ای کالاها'));
    fireEvent.change(await within(drawer).findByLabelText('فهرست قیمت'), { target: { value: 'عمده' } });
    expect(within(drawer).getByText('قیمتی در این فهرست ندارد')).toBeTruthy();
    fireEvent.change(within(drawer).getByLabelText('تعداد انگشتر فیروزه'), { target: { value: '1' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'افزودن به پیش‌فاکتور' }));
    fireEvent.click(within(drawer).getByRole('button', { name: 'صدور پیش‌فاکتور' }));
    expect(await screen.findByText('proforma form')).toBeTruthy();
    expect(sent?.lines).toMatchObject([{ quantity: 1, unitPrice: 0 }]);
    expect(vi.mocked(toast).mock.calls.map(([text]) => String(text)).join()).toContain('قیمتی به ارز این پرونده ندارد');
  });

  it('shows the raw materials on their own button, and no price to who may not see one', async () => {
    may.price = false;
    server();
    const drawer = await openDrawer();
    fireEvent.click(within(drawer).getByText('استعلام موجودی لحظه‌ای کالاها'));
    await within(drawer).findByText('انگشتر فیروزه');
    fireEvent.click(within(drawer).getByRole('button', { name: 'مواد اولیه' }));
    expect(await within(drawer).findByText('مهره فیروزه')).toBeTruthy();
    expect(within(drawer).queryByText('انگشتر فیروزه')).toBeNull();
    expect(fetchJson.mock.calls.some(([url]) => String(url).startsWith('/items/prices'))).toBe(false);
  });

  it('are one line each, go off with a quantity of zero, and never carry a number of another currency', () => {
    const two = withLeadPick(withLeadPick([], pick()), pick({ quantity: 5 }));
    expect(two).toEqual([pick({ quantity: 5 })]);
    expect(withLeadPick(two, pick({ quantity: 0 }))).toEqual([]);
    expect(pickedInvoiceLines([pick(), pick({ itemId: 9, name: 'gone' })], [ring], 'IRR')).toMatchObject({ lines: [{ unitPrice: 0, quantity: 2 }], withoutPrice: ['a'], missing: ['gone'] });
  });
});
