import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import InvoicesListPage from '../../pages/InvoicesListPage';
import { SearchProvider } from '../../SearchContext';
import { VoucherAwaitingInvoice, VoucherPrimaryActionCell } from '../../components/accounting/vouchers/VoucherPrimaryActionCell';

// request 23: a sales invoice is marked «منتظر تأیید» from its own menu and approved from its window; its voucher waits
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('react-hot-toast', () => ({ toast: { success: vi.fn(), error: vi.fn() }, default: { success: vi.fn(), error: vi.fn() } }));
const REFUSED = 'سند حسابداری فاکتور تأیید شده است';
const granted = new Set<string>();
vi.mock('../../contexts/AuthContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../contexts/AuthContext')>()),
  useHasPermission: (key: string) => granted.has(key),
  useHasAnyPermission: (keys: readonly string[]) => keys.some(key => granted.has(key)),
}));

const mark = { id: 3, reason: 'نرخ یورو قطعی نیست', markedByName: 'کاربر یک', markedAt: '2026-12-01T08:00:00Z', approvedByName: '', approvedAt: null, approvalNote: '' };
const old = { id: 2, reason: 'دلیل قبلی', markedByName: 'کاربر یک', markedAt: '2026-11-01T08:00:00Z', approvedByName: 'کاربر دو', approvedAt: '2026-11-02T08:00:00Z', approvalNote: 'پرسیده شد' };
const base = {
  type: 'invoice', status: 'final', date: '2026-10-01', currency: 'IRR', buyer_name: 'مشتری', itemsCount: 1, totalQuantity: 1,
  totalAmount: 1000, payableAmount: 1000, paidAmount: 0, remainingAmount: 1000, settlementStatus: 'unpaid',
};
const docs = [{ ...base, id: 1, ref_number: 'INV-1', version: 4, awaitingApproval: null }, { ...base, id: 2, ref_number: 'INV-2', version: 7, awaitingApproval: mark }];
const puts = () => fetchJson.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === 'PUT')
  .map(([url, init]) => [url, JSON.parse((init as { body: string }).body)]);

function open(refusal?: Error) {
  fetchJson.mockImplementation((url: string, init?: { method?: string }) => {
    if (init?.method === 'PUT') return refusal ? Promise.reject(refusal) : Promise.resolve({ awaiting: true, version: 5 });
    if (url.startsWith('/documents?')) return Promise.resolve({ data: docs, total: 2, page: 1, totalPages: 1 });
    if (url === '/documents/2') return Promise.resolve({ ...docs[1], items: [], approvals: [old, mark] });
    if (url === '/documents/1') return Promise.resolve({ ...docs[0], items: [], approvals: [] });
    if (url.startsWith('/workflow/instance/')) return Promise.resolve({ instance: null });
    return Promise.resolve([]);
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SearchProvider><MemoryRouter><InvoicesListPage /></MemoryRouter></SearchProvider>
    </QueryClientProvider>,
  );
}
const rowOf = async (ref: string) => (await screen.findByText(ref)).closest('tr') as HTMLElement;
const details = async (ref: string) => {
  fireEvent.click(within(await rowOf(ref)).getByTitle('مشاهده ریز اقلام و ارقام سند'));
  return screen.findByText('وضعیت تسویه مالی:');
};

afterEach(() => { cleanup(); fetchJson.mockReset(); granted.clear(); });

describe('an invoice that waits for its approval', () => {
  it('is badged in the list, found by the status filter, and marked from the row menu with its reason and version', async () => {
    granted.add('documents.finalize');
    open();
    expect(within(await rowOf('INV-۲')).getByText('منتظر تأیید').getAttribute('title')).toBe(mark.reason);
    const row = await rowOf('INV-۱');
    expect(within(row).queryByText('منتظر تأیید')).toBeNull();
    fireEvent.click(within(row).getByTitle('عملیات سند'));
    fireEvent.click(await screen.findByText('علامت «منتظر تأیید»'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('دلیل (اختیاری)'), { target: { value: ' قیمت معلوم نیست ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'علامت «منتظر تأیید»' }));
    await waitFor(() => expect(puts()).toEqual([['/documents/1/approval', { awaiting: true, text: 'قیمت معلوم نیست', version: 4 }]]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.change(screen.getByDisplayValue('همه وضعیت‌ها'), { target: { value: 'awaiting_approval' } });
    await waitFor(() => expect(fetchJson.mock.calls.some(([url]) => String(url).startsWith('/documents?') && String(url).includes('awaitingApproval=true') && !String(url).includes('status='))).toBe(true));
  });

  it('shows its reason and earlier approvals in its window, where it is approved with a note', async () => {
    granted.add('documents.finalize');
    open();
    await details('INV-۲');
    const panel = await screen.findByRole('region', { name: 'تأیید فاکتور' });
    await within(panel).findByText(/کاربر دو/);
    for (const part of [mark.reason, 'کاربر یک', 'پرسیده شد', 'دلیل قبلی']) expect(panel.textContent).toContain(part);
    fireEvent.click(within(panel).getByRole('button', { name: 'تأیید فاکتور' }));
    fireEvent.change(await screen.findByLabelText('توضیح (اختیاری)'), { target: { value: 'قطعی شد' } });
    const buttons = screen.getAllByRole('button', { name: 'تأیید فاکتور' });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(puts()).toEqual([['/documents/2/approval', { awaiting: false, text: 'قطعی شد', version: 7 }]]));
  });

  it('shows the reason of a refusal and keeps the window open', async () => {
    granted.add('documents.finalize');
    open(Object.assign(new Error(REFUSED), { status: 409 }));
    fireEvent.click(within(await rowOf('INV-۱')).getByTitle('عملیات سند'));
    fireEvent.click(await screen.findByText('علامت «منتظر تأیید»'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'علامت «منتظر تأیید»' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain(REFUSED);
  });

  it('reads the invoice again after a colleague changed it, so the next try carries the new version', async () => {
    granted.add('documents.finalize');
    open(Object.assign(new Error(REFUSED), { status: 409, code: 'OCC_CONFLICT' }));
    await details('INV-۲');
    const read = () => fetchJson.mock.calls.filter(([url, init]) => url === '/documents/2' && (init as { method?: string } | undefined)?.method === undefined).length;
    const before = read();
    fireEvent.click(within(await screen.findByRole('region', { name: 'تأیید فاکتور' })).getByRole('button'));
    const buttons = await screen.findAllByRole('button', { name: 'تأیید فاکتور' });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(read()).toBe(before + 1));
    expect((await screen.findByRole('alert')).textContent).toContain(REFUSED);
  });

  it('a user without documents.finalize sees the mark but neither marks nor approves', async () => {
    granted.add('documents.view');
    open();
    await details('INV-۲');
    const panel = await screen.findByRole('region', { name: 'تأیید فاکتور' });
    expect(panel.textContent).toContain(mark.reason);
    expect(within(panel).queryByRole('button')).toBeNull();
    expect(screen.queryByTitle('کارهای بیشتر این فاکتور')).toBeNull();
  });
});

describe('the voucher of a waiting invoice', () => {
  it('has the badge with the invoice number and no approve or finalize button', () => {
    for (const status of ['draft', 'approved']) {
      render(<><VoucherAwaitingInvoice invoice="1005" /><VoucherPrimaryActionCell status={status} awaitingInvoice="1005" onApprove={vi.fn()} onFinalize={vi.fn()} /></>);
      expect(screen.getByText('منتظر تأیید').getAttribute('title')).toContain('۱۰۰۵');
      expect(screen.getByText('اول تأیید فاکتور')).toBeTruthy();
      expect(screen.queryByRole('button')).toBeNull();
      cleanup();
    }
    render(<><VoucherAwaitingInvoice invoice={null} /><VoucherPrimaryActionCell status="draft" awaitingInvoice={null} onApprove={vi.fn()} /></>);
    expect(screen.queryByText('منتظر تأیید')).toBeNull();
    expect(screen.getByRole('button').textContent).toContain('تأیید سند');
  });
});
