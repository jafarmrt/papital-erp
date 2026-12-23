import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { fetchJson, toastFn, confirmAction, perms } = vi.hoisted(() => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { fetchJson: vi.fn(), toastFn: t, confirmAction: vi.fn(), perms: { keys: [] as string[] } };
});
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args), isAbortError: () => false }));
vi.mock('react-hot-toast', () => ({ default: toastFn, toast: toastFn }));
vi.mock('../../components/ConfirmDialogHost', () => ({ confirmAction: (...a: unknown[]) => confirmAction(...a) }));
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: (key: string) => perms.keys.includes(key) }));
vi.mock('../../components/common/JalaliDateInput', () => ({
  JalaliDateInput: ({ id, value, onChange }: { id: string; value: string; onChange: (iso: string) => void }) => (
    <input id={id} value={value} onChange={e => onChange(e.target.value)} />
  ),
}));

import { AccountingLockPanel } from '../../components/accounting/AccountingLockPanel';

const open = { lockDate: null, reason: '', version: 1, updatedByName: '', updatedAt: null };
const locked = { lockDate: '2026-05-21', reason: 'اظهارنامهٔ بهار', version: 3, updatedByName: 'حسابدار', updatedAt: '2026-06-01T08:00:00Z' };
let state: unknown = open;
let put: (body: unknown) => unknown = () => ({ ...locked, version: 2 });
const puts = () => fetchJson.mock.calls.filter(([, init]) => (init as { method?: string })?.method === 'PUT').map(([, init]) => JSON.parse((init as { body: string }).body));

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><AccountingLockPanel /></QueryClientProvider>);
}
const day = () => screen.findByLabelText<HTMLInputElement>('آخرین روز قفل‌شده');

beforeEach(() => {
  state = open;
  put = () => ({ ...locked, version: 2 });
  perms.keys = ['accounting.fiscal_close'];
  fetchJson.mockReset();
  fetchJson.mockImplementation(async (_url: string, init?: { method?: string; body?: string }) => (init?.method === 'PUT' ? put(JSON.parse(init.body!)) : state));
  toastFn.success.mockReset(); toastFn.error.mockReset();
  confirmAction.mockReset(); confirmAction.mockResolvedValue(true);
});
afterEach(() => { cleanup(); });

describe('the lock date of the accounts', () => {
  it('locks up to the chosen day after a confirmation', async () => {
    renderPanel();
    expect(await screen.findByText('اکنون هیچ روزی قفل نیست.')).toBeTruthy();
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'قفل کردن تا این روز' });
    expect(button.disabled).toBe(true);
    fireEvent.change(await day(), { target: { value: '2026-05-21' } });
    fireEvent.click(button);
    await waitFor(() => expect(puts()).toEqual([{ lockDate: '2026-05-21', version: 1 }]));
    await waitFor(() => expect(toastFn.success).toHaveBeenCalledWith('حساب‌ها تا پایان ۱۴۰۵/۰۲/۳۱ قفل شد.'));
  });

  it('names the drafts that must be settled first', async () => {
    put = () => { throw Object.assign(new Error('there are drafts'), { code: 'ACCOUNTING_LOCK_HAS_DRAFTS', details: { count: 22, drafts: [{ id: 4, voucherNumber: 118, date: '2026-05-10', description: 'اجاره' }] } }); };
    renderPanel();
    fireEvent.change(await day(), { target: { value: '2026-05-21' } });
    fireEvent.click(screen.getByRole('button', { name: 'قفل کردن تا این روز' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('۲۲ سند پیش‌نویس');
    expect(alert.textContent).toContain('سند ۱۱۸، ۱۴۰۵/۰۲/۲۰: اجاره');
    expect(alert.textContent).toContain('و ۲۱ سند دیگر.');
    expect(toastFn.error).not.toHaveBeenCalled();
    fireEvent.change(await day(), { target: { value: '2026-04-20' } });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('takes the lock off only with a reason, for a user who may reopen a year', async () => {
    state = locked;
    perms.keys = ['accounting.fiscal_reopen'];
    renderPanel();
    expect(await screen.findByText('حساب‌ها تا پایان ۱۴۰۵/۰۲/۳۱ قفل است.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'خالی کردن تاریخ' }));
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'برداشتن قفل' });
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('دلیل باز کردن روزها'), { target: { value: 'سند جاافتاده' } });
    fireEvent.click(button);
    await waitFor(() => expect(puts()).toEqual([{ lockDate: null, reason: 'سند جاافتاده', version: 3 }]));
  });

  it('a user who only closes years cannot open locked days, and the page says which permission does', async () => {
    state = locked;
    renderPanel();
    fireEvent.change(await day(), { target: { value: '2026-04-20' } });
    fireEvent.change(screen.getByLabelText('دلیل باز کردن روزها'), { target: { value: 'سند جاافتاده' } });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'عقب بردن قفل' }).disabled).toBe(true);
    expect(screen.getByText(/بازگشایی سال مالی/)).toBeTruthy();
  });

  it('other users see the lock without the form', async () => {
    state = locked;
    perms.keys = ['accounting.vouchers'];
    renderPanel();
    expect(await screen.findByText('حساب‌ها تا پایان ۱۴۰۵/۰۲/۳۱ قفل است.')).toBeTruthy();
    expect(screen.getByText(/اظهارنامهٔ بهار/)).toBeTruthy();
    expect(screen.queryByLabelText('آخرین روز قفل‌شده')).toBeNull();
  });

  it('a read that fails is said with its reason and can be tried again; it never reads as no locked day', async () => {
    const OFFLINE = 'ارتباط با سرور قطع شد';
    let answers = false;
    fetchJson.mockImplementation(async () => {
      if (!answers) throw new Error(OFFLINE);
      return locked;
    });
    renderPanel();
    expect(await screen.findByText('تاریخ قفل خوانده نشد')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(OFFLINE);
    expect(screen.queryByText('اکنون هیچ روزی قفل نیست.')).toBeNull();
    answers = true;
    fireEvent.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(await screen.findByText('حساب‌ها تا پایان ۱۴۰۵/۰۲/۳۱ قفل است.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
