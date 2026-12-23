import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

let ledgerLoading = false;
// v10.0.x (TD-1240): ردیف «مانده ابتدای دوره» کاوشگر حساب سند ندارد — نه شماره «۰»، نه کد «[]»، نه دکمه سند ۰
const loadVoucherDetail = vi.fn(async () => null);
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await import('../../lib/rialDisplay');
  return { useRialDisplay: () => rialDisplayOf('IRR') };
});
vi.mock('../../hooks/useCompanyName', () => ({ useCompanyName: () => '' }));
vi.mock('../../hooks/accounting/useVoucherQueries', () => ({ useVoucherDetailLoader: () => loadVoucherDetail }));
vi.mock('../../hooks/accounting/useAccountExplorerQueries', () => ({
  useExplorerLedgerQuery: () => ({
    loading: ledgerLoading,
    hasFilter: true,
    read: { loading: false, error: null, known: true, retry: () => undefined },
    ledger: {
      items: [
        { voucherId: 0, voucherNumber: 0, date: '2026-03-21', description: 'مانده ابتدای دوره', accountName: '', accountCode: '', debit: 0, credit: 0, runningBalance: 5000, isOpening: true },
        { voucherId: 31, voucherNumber: 31, date: '2026-04-02', description: 'فروش نقدی', accountName: 'صندوق', accountCode: '1001', debit: 2000, credit: 0, runningBalance: 7000 },
      ],
      totalDebit: 2000,
      totalCredit: 0,
      finalBalance: 7000,
    },
  }),
}));

import type { Customer } from '../../types';
import { shown } from './helpers/shownText';
import { AccountExplorerTab } from '../../components/accounting/AccountExplorerTab';

afterEach(cleanup);

describe('account explorer opening row (TD-1240)', () => {
  it('shows the opening balance without a voucher number, an empty code or a voucher button', () => {
    render(<AccountExplorerTab accounts={[]} customers={[]} personnelList={[]} bankAccounts={[]} />);
    const openingRow = screen.getByText('مانده ابتدای دوره').closest('tr') as HTMLTableRowElement;
    expect(openingRow).toBeTruthy();
    expect(openingRow.textContent).not.toContain('[]');
    expect(within(openingRow).queryByText('۰')).toBeNull();
    expect(within(openingRow).queryByTitle('مشاهده کامل سند حسابداری')).toBeNull();
    const voucherRow = screen.getByText('فروش نقدی').closest('tr') as HTMLTableRowElement;
    expect(within(voucherRow).getByTitle('مشاهده کامل سند حسابداری')).toBeTruthy();
    expect(within(voucherRow).getByText(shown('[۱۰۰۱]'))).toBeTruthy();
  });

  // full review, package 9: the filters stay off the paper, so its heading says whose card it is
  it('the printed heading names the chosen party, whatever its rows say, and the typed name apart from it', () => {
    render(<AccountExplorerTab accounts={[]} customers={[{ id: 7, name: 'گالری نمونه', partyType: 'customer' }] as Customer[]} personnelList={[]} bankAccounts={[]} />);
    const heading = () => screen.getByTestId('report-print-header').textContent;
    fireEvent.click(screen.getByText('کارت حساب تفصیلی شناور (اشخاص / بانک)'));
    fireEvent.change(screen.getByDisplayValue('همه انواع تفصیلی‌ها'), { target: { value: 'customer' } });
    expect(heading()).toContain('مشتریان و خریداران');
    fireEvent.click(screen.getByText('جست‌وجو یا انتخاب مشتری...'));
    fireEvent.click(screen.getByRole('option', { name: /گالری نمونه/ }));
    fireEvent.change(screen.getByPlaceholderText('جست‌وجوی نام تفصیلی...'), { target: { value: 'نقره' } });
    expect(heading()).toContain('طرف حساب / تفصیلی:گالری نمونه');
    expect(heading()).toContain('نام تفصیلی شامل:«نقره»');
  });

  it('cannot be printed while the rows of another choice are being read', () => {
    const page = <AccountExplorerTab accounts={[]} customers={[]} personnelList={[]} bankAccounts={[]} />;
    const { rerender } = render(page);
    const print = () => screen.getByRole('button', { name: /چاپ/ }) as HTMLButtonElement;
    expect(print().disabled).toBe(false);
    ledgerLoading = true;
    rerender(<AccountExplorerTab accounts={[]} customers={[]} personnelList={[]} bankAccounts={[]} />);
    expect(print().disabled).toBe(true);
    ledgerLoading = false;
  });
});
