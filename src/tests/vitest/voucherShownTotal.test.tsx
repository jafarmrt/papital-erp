import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args), getAuthToken: () => null, isAbortError: () => false }));

import { JournalVouchersTab } from '../../components/accounting/JournalVouchersTab';
import { voucherShownTotal } from '../../lib/accounting/voucherPrintAmounts';

afterEach(() => { cleanup(); fetchJson.mockReset(); });

/**
 * v12: the total of a voucher in more than one currency, in the voucher list and the reversal window. Red on v12.6.3: a
 * payment of 1,000 dollars with an exchange loss of 50,000,000 rials was listed as 50,001,000 dollars.
 */
const row = (debit: number, credit: number, currency = 'USD', exchangeRate = 1) => ({ id: debit + credit, accountId: 1, debit, credit, currency, exchangeRate });
const WITH_LOSS = [row(1000, 0, 'USD', 550_000), row(50_000_000, 0, 'IRR'), row(0, 1000, 'USD', 600_000)];

describe('total shown for a voucher', () => {
  it('a voucher in one currency at one rate keeps its own total', () => {
    expect(voucherShownTotal({ totalDebit: 1000, currency: 'USD', items: [row(1000, 0, 'USD', 600_000), row(0, 1000, 'USD', 600_000)] })).toEqual({ amount: 1000, currency: 'USD' });
    expect(voucherShownTotal({ totalDebit: 5000, currency: '', items: [] })).toEqual({ amount: 5000, currency: 'IRR' });
  });

  it('a voucher of euro rows under a rial header is in euros', () => {
    for (const currency of ['IRR', null, undefined]) {
      expect(voucherShownTotal({ totalDebit: 12.345, currency, items: [row(12.345, 0, 'EUR', 700_000), row(0, 12.345, 'EUR', 700_000)] })).toEqual({ amount: 12.345, currency: 'EUR' });
    }
  });

  it('a voucher of dollars and rials, or of two rates, is worth its rial total', () => {
    expect(voucherShownTotal({ totalDebit: 50_001_000, currency: 'USD', items: WITH_LOSS })).toEqual({ amount: 600_000_000, currency: 'IRR' });
    expect(voucherShownTotal({ totalDebit: 1000, currency: 'USD', items: [row(400, 0, 'USD', 500_000), row(600, 0, 'USD', 600_000), row(0, 1000, 'USD', 560_000)] }))
      .toEqual({ amount: 560_000_000, currency: 'IRR' });
  });

  it('the voucher list shows it', async () => {
    fetchJson.mockImplementation((url: string) => (String(url).startsWith('/accounting/vouchers?')
      ? Promise.resolve({
        data: [{ id: 1, voucherNumber: 7, date: '2026-12-01', voucherType: 'treasury', status: 'draft', totalDebit: 50_001_000, totalCredit: 1000, currency: 'USD', description: 'payment with a loss', items: WITH_LOSS, attachments: [] }],
        total: 1, page: 1, limit: 20, statusCounts: { draft: 1, approved: 0, permanent: 0 },
      })
      : Promise.resolve({ instance: null })));
    const noop = () => undefined;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <JournalVouchersTab onRefresh={noop} onOpenNewVoucher={noop} onEditVoucher={noop} onDeleteVoucher={() => Promise.resolve()} onPrintVoucher={noop} onApproveVoucher={() => Promise.resolve()} />
      </QueryClientProvider>,
    );
    const cell = (await screen.findByText('payment with a loss')).closest('tr')?.querySelector('[data-label="مبلغ کل"]');
    expect(cell?.textContent).toContain('۶۰۰٬۰۰۰٬۰۰۰');
    expect(cell?.textContent).not.toContain('۵۰٬۰۰۱٬۰۰۰');
  });
});
