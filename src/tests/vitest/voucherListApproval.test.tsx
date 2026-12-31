import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  getAuthToken: () => null,
  isAbortError: () => false,
}));

import { JournalVouchersTab } from '../../components/accounting/JournalVouchersTab';
import { EMPTY_VOUCHER_FILTERS, type VoucherListFilters } from '../../lib/accounting/voucherList';
import type { VoucherApprovalPreview } from '../../lib/accounting/voucherApproval';

// v12: «تأیید همه پیش‌نویس‌های این فهرست»; before, only the twenty vouchers of a page were ticked and approved at a time
interface Sent { ids: number[]; versions: number[] }
const sent: Sent[] = [];
let preview: VoucherApprovalPreview;
let rows: object[];
let onPart: (part: Sent, index: number) => unknown;

const vouchers = (count: number) => Array.from({ length: count }, (_, i) => ({ id: i + 1, version: i % 3 + 1 }));
const approveAll = (part: Sent) => ({ approvedCount: part.ids.length, ids: part.ids, refused: [] });

beforeEach(() => {
  sent.length = 0;
  rows = [];
  onPart = approveAll;
  preview = { vouchers: vouchers(250), amount: '1500000', currency: 'IRR', refused: [], left: 0 };
  fetchJson.mockImplementation(async (url: string, options?: { body?: string }) => {
    if (url.startsWith('/accounting/vouchers/approval-preview')) return preview;
    if (url === '/accounting/vouchers/batch-approve') {
      const part = JSON.parse(options?.body ?? '{}') as Sent;
      sent.push(part);
      return onPart(part, sent.length - 1);
    }
    if (url.startsWith('/accounting/vouchers?')) return { data: rows, total: rows.length, page: 1, limit: 20, statusCounts: { draft: 253, approved: 4, permanent: 0 } };
    return { instance: null };
  });
});
afterEach(() => { cleanup(); fetchJson.mockReset(); });

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
);
const nothing = async () => undefined;
const show = (filters: Partial<VoucherListFilters> = {}, mayApprove = true) => render(
  <JournalVouchersTab onRefresh={() => undefined} onOpenNewVoucher={() => undefined} onEditVoucher={() => undefined} onDeleteVoucher={nothing} onPrintVoucher={() => undefined}
    onBatchApproveVouchers={mayApprove ? nothing : undefined} initialFilters={{ ...EMPTY_VOUCHER_FILTERS, ...filters }} />,
  { wrapper },
);
const openWindow = async (name: RegExp) => {
  fireEvent.click(await screen.findByRole('button', { name }));
  return within(await screen.findByRole('dialog'));
};
const previews = () => fetchJson.mock.calls.map(c => String(c[0])).filter(url => url.includes('approval-preview'));

describe('approving every draft of the voucher list', () => {
  it('shows the count, the amount and what stays, and approves exactly those a part at a time', async () => {
    preview.refused = [{ kind: 'awaiting_invoice', voucherNumbers: [31, 32] }, { kind: 'locked_day', voucherNumbers: [40] }];
    show({ status: 'draft', voucherType: 'sales', startDate: '2026-08-23', endDate: '2026-09-22', search: 'سند' });
    const dialog = await openWindow(/تأیید همه پیش‌نویس‌های این فهرست \(۲۵۳\)/);
    expect(await dialog.findByText('۲۵۰ سند')).toBeTruthy();
    expect(dialog.getByText(/۱,۵۰۰,۰۰۰|۱٬۵۰۰٬۰۰۰|۱۵۰,۰۰۰|۱۵۰٬۰۰۰/)).toBeTruthy();
    expect(dialog.getByText(/از ۱۴۰۵\/۰۶\/۰۱، تا ۱۴۰۵\/۰۶\/۳۱، نوع «.+»، جست‌وجوی «سند»/)).toBeTruthy();
    expect(dialog.getByText(/۲ سند \(۳۱، ۳۲\): فاکتور فروش آن منتظر تأیید است/)).toBeTruthy();
    expect(Object.fromEntries(new URL(previews()[0], 'http://x').searchParams)).toEqual({ voucherType: 'sales', search: 'سند', startDate: '2026-08-23', endDate: '2026-09-22' });
    expect(sent).toHaveLength(0);

    fireEvent.click(dialog.getByRole('button', { name: 'تأیید ۲۵۰ سند' }));
    expect(await dialog.findByText('۲۵۰ سند پیش‌نویس تأیید حسابداری شد.')).toBeTruthy();
    expect(sent.map(part => part.ids.length)).toEqual([200, 50]);
    expect(sent.flatMap(part => part.ids.map((id, i) => ({ id, version: part.versions[i] })))).toEqual(preview.vouchers);
  });

  it('says what the server left out after the preview, and what was done when a part got no answer', async () => {
    const noAnswer = 'ارتباط قطع شد';
    onPart = (part, index) => {
      if (index === 0) return { approvedCount: 199, ids: part.ids, refused: [{ id: 7, voucherNumber: 77, reason: 'پس از خلاصه‌ای که دیدید ویرایش شده است' }] };
      throw new Error(noAnswer);
    };
    show();
    const dialog = await openWindow(/تأیید همه پیش‌نویس‌ها \(۲۵۳\)/);
    fireEvent.click(await dialog.findByRole('button', { name: 'تأیید ۲۵۰ سند' }));
    expect(await dialog.findByText(/۱۹۹ سند پیش‌نویس تأیید حسابداری شد؛ ۱ سند تأیید نشد: سند ۷۷/)).toBeTruthy();
    expect(dialog.getByText(/کار نیمه‌تمام ماند: ارتباط قطع شد/)).toBeTruthy();
    preview = { ...preview, vouchers: vouchers(51) };
    fireEvent.click(dialog.getByRole('button', { name: 'دیدن بقیه' }));
    expect(await dialog.findByRole('button', { name: 'تأیید ۵۱ سند' })).toBeTruthy();
  });

  it('stops after the part under way', async () => {
    let answer: () => void = () => undefined;
    onPart = part => new Promise(resolve => { answer = () => resolve(approveAll(part)); });
    show();
    const dialog = await openWindow(/تأیید همه پیش‌نویس‌ها/);
    fireEvent.click(await dialog.findByRole('button', { name: 'تأیید ۲۵۰ سند' }));
    fireEvent.click(await dialog.findByRole('button', { name: 'توقف' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    answer();
    expect(await dialog.findByText('کار را پیش از پایان متوقف کردید؛ بقیه پیش‌نویس مانده است.')).toBeTruthy();
    expect(dialog.getByText('۲۰۰ سند پیش‌نویس تأیید حسابداری شد.')).toBeTruthy();
    expect(sent).toHaveLength(1);
  });

  it('stops when the page is left, and keeps the ticks of the list when the window is only looked at', async () => {
    let answer: () => void = () => undefined;
    onPart = part => new Promise(resolve => { answer = () => resolve(approveAll(part)); });
    rows = [{ id: 1, voucherNumber: 1, date: '2026-10-01', voucherType: 'general', status: 'draft', totalDebit: 1, totalCredit: 1, description: 'a', items: [], attachments: [] }];
    const page = show();
    await screen.findByText('a');
    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    expect(screen.getByText('۱ سند انتخاب شده است')).toBeTruthy();
    const dialog = await openWindow(/تأیید همه پیش‌نویس‌ها/);
    fireEvent.click(dialog.getByRole('button', { name: 'انصراف' }));
    expect(screen.getByText('۱ سند انتخاب شده است')).toBeTruthy();
    fireEvent.click(await (await openWindow(/تأیید همه پیش‌نویس‌ها/)).findByRole('button', { name: 'تأیید ۲۵۰ سند' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    page.unmount();
    answer();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(sent).toHaveLength(1);
  });

  it('is not offered to who may not approve, nor in a list of approved vouchers', async () => {
    show({}, false);
    await screen.findByText('سندی با این مشخصات یافت نشد');
    expect(screen.queryByRole('button', { name: /تأیید همه پیش‌نویس/ })).toBeNull();
    cleanup();
    show({ status: 'approved' });
    await screen.findByText('سندی با این مشخصات یافت نشد');
    expect(screen.queryByRole('button', { name: /تأیید همه پیش‌نویس/ })).toBeNull();
  });

  it('offers no approval when every draft has to stay, and says so when nothing was read', async () => {
    preview = { ...preview, vouchers: [], amount: '0', refused: [{ kind: 'own_voucher', voucherNumbers: [5] }] };
    show();
    const dialog = await openWindow(/تأیید همه پیش‌نویس‌ها/);
    expect(await dialog.findByText(/هیچ‌کدام از سندهای پیش‌نویس/)).toBeTruthy();
    expect(dialog.queryByRole('button', { name: /تأیید .* سند/ })).toBeNull();
    cleanup();
    fetchJson.mockImplementation(async (url: string) => {
      if (url.includes('approval-preview')) throw new Error('no answer');
      return { data: [], total: 0, statusCounts: { draft: 3 } };
    });
    show();
    const failed = await openWindow(/تأیید همه پیش‌نویس‌ها/);
    expect(await failed.findByText('پیش‌نویس‌های این فهرست از سرور خوانده نشد')).toBeTruthy();
  });
});
