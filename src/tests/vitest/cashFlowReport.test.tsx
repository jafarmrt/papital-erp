import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * v12: the window «گزارش جریان نقدینگی» shows the server's answer (`CashFlowReport`, one contract for both) as it is: five
 * sums per currency, a row per account and the months; currencies are never added together and a failed read says so.
 */

const { fetchJson, toastError } = vi.hoisted(() => ({ fetchJson: vi.fn(), toastError: vi.fn() }));
vi.mock('../../api', () => ({ fetchJson, api: {} }));
vi.mock('react-hot-toast', () => ({ toast: { success: vi.fn(), error: toastError } }));

import { CashFlowModal } from '../../components/accounting/treasury/CashFlowModal';
import type { CashFlowReport } from '../../lib/treasury/cashFlowReport';

const zero = { opening: '0', started: '0', receipts: '0', payments: '0', transfers: '0', closing: '0' };
const REPORT: CashFlowReport = {
  period: { startDate: '2026-09-23', endDate: '2026-10-22' },
  currencies: [
    {
      currency: 'IRR',
      totals: { opening: '3000000', started: '500000', receipts: '600000', payments: '450000', transfers: '0', closing: '3650000', net: '150000' },
      fromCustomers: '580000',
      accounts: [
        { accountId: 1, title: 'بانک الف', type: 'bank', active: true, opening: '3000000', started: '0', receipts: '600000', payments: '450000', transfers: '-250000', closing: '2900000' },
        { accountId: 2, title: 'صندوق ب', type: 'cash', active: false, opening: '0', started: '500000', receipts: '0', payments: '0', transfers: '250000', closing: '750000' },
      ],
      months: [{ month: '1405/07', receipts: '600000', payments: '450000', net: '150000' }],
    },
    {
      currency: 'USD',
      totals: { ...zero, receipts: '7', closing: '7', net: '7' },
      fromCustomers: '7',
      accounts: [{ accountId: 3, title: 'حساب دلاری', type: 'bank', active: true, ...zero, receipts: '7', closing: '7' }],
      months: [{ month: '1405/07', receipts: '7', payments: '0', net: '7' }],
    },
  ],
  withoutAccount: 2,
};

function renderWindow() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><CashFlowModal isOpen onClose={() => undefined} /></QueryClientProvider>);
}

beforeEach(() => { fetchJson.mockReset(); toastError.mockReset(); });
afterEach(cleanup);

describe('cash flow window', () => {
  it('shows the sums, the accounts and the months of each currency apart', async () => {
    fetchJson.mockResolvedValue(REPORT);
    renderWindow();
    const rial = await screen.findByRole('region', { name: 'جریان نقدینگی ریال' });
    for (const [label, amount] of [['مانده اول دوره', '۳٬۰۰۰٬۰۰۰'], ['ورودی نقدینگی', '۶۰۰٬۰۰۰'], ['خروجی نقدینگی', '۴۵۰٬۰۰۰'], ['جریان خالص نقد', '۱۵۰٬۰۰۰'], ['مانده پایان دوره', '۳٬۶۵۰٬۰۰۰']]) {
      expect(within(rial).getByText(label).parentElement?.textContent).toContain(amount);
    }
    // the first balance of an account that started in the period: without it the cards would not add up
    expect(within(rial).getByText('مانده اول دوره').parentElement?.textContent).toContain('۵۰۰٬۰۰۰');
    expect(within(rial).getByText('ورودی نقدینگی').parentElement?.textContent).toContain('از مشتریان: ۵۸۰٬۰۰۰');
    const bank = within(rial).getByText('بانک الف').closest('tr') as HTMLElement;
    expect(bank.textContent).toContain('۲٬۹۰۰٬۰۰۰');
    expect(within(rial).getByText('صندوق ب').closest('tr')?.textContent).toMatch(/صندوق، غیرفعال.*۵۰۰٬۰۰۰.*۷۵۰٬۰۰۰/);
    expect(within(rial).getByText('انتقال بین حساب‌ها')).toBeTruthy();
    expect(within(rial).getByText('۱۴۰۵/۰۷').closest('tr')?.textContent).toContain('۱۵۰٬۰۰۰');

    const dollars = screen.getByRole('region', { name: /دلار/ });
    expect(within(dollars).getByText('مانده پایان دوره').parentElement?.textContent).toContain('۷');
    // no transfer and no account started in the period: no such columns, and one account needs no sum row
    expect(within(dollars).queryByText('انتقال بین حساب‌ها')).toBeNull();
    expect(within(dollars).queryByText('موجودی آغاز حساب')).toBeNull();
    expect(within(dollars).queryByText('جمع')).toBeNull();
    expect(within(dollars).queryByText(/حساب‌های تازه/)).toBeNull();
    expect(screen.getByText(/^۲ دریافت، پرداخت یا چک قدیمی/)).toBeTruthy();
  });

  it('says when there is no account and when the read failed', async () => {
    fetchJson.mockResolvedValueOnce({ period: { startDate: null, endDate: null }, currencies: [], withoutAccount: 0 } satisfies CashFlowReport);
    const { unmount } = renderWindow();
    expect(await screen.findByText('تا پایان این بازه هیچ حساب بانک یا صندوقی باز نبوده است.')).toBeTruthy();
    unmount();

    fetchJson.mockRejectedValueOnce(new Error(''));
    renderWindow();
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith('دریافت گزارش جریان نقدینگی انجام نشد'));
    expect(screen.getByText(/^گزارش خوانده نشد/)).toBeTruthy();
  });
});
