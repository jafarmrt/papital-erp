import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';

const { fetchJson, toastFn } = vi.hoisted(() => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { fetchJson: vi.fn(), toastFn: t };
});
vi.mock('../../api', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  isAbortError: (err: unknown) => (err as { name?: string } | null)?.name === 'AbortError',
  getAuthToken: () => null,
}));
vi.mock('react-hot-toast', () => ({ default: toastFn, toast: toastFn, Toaster: () => null }));

import { NewVoucherModal } from '../../components/accounting/NewVoucherModal';
import { appQueryClient } from './helpers/queryWrapper';

/** Persian text the tests compare with, kept apart from the assertions (AGENTS §1.8, terminal English) */
const SHOWN = {
  noAmount: 'هنوز مبلغ معتبری در ردیف‌های سند وارد نشده است',
  notBalanced: 'سند حسابداری هنوز تراز نیست!',
  difference: 'مابه‌التفاوت',
  gap: 'اختلاف:',
  addBalancingRow: /افزودن سطر موازنه‌کننده/,
  autoBalance: 'تراز خودکار با سطر جدید',
  debitMore: '(بدهکار بیشتر است)',
  descriptionLabel: 'شرح کلی سند حسابداری *',
  rowDescription: 'شرح ردیف',
} as const;

const accounts = [
  { id: 1201, code: '1201', name: 'Receivables', level: 'subsidiary', accountType: 'asset', nature: 'debit' },
  { id: 5001, code: '5001', name: 'Sales', level: 'subsidiary', accountType: 'revenue', nature: 'credit' },
];

const onSave = vi.fn();
const openForm = () => render(
  <QueryClientProvider client={appQueryClient()}>
    <NewVoucherModal isOpen onClose={vi.fn()} accounts={accounts as never} customers={[]} personnelList={[]} onSave={onSave} />
  </QueryClientProvider>,
);
const shownText = () => document.body.textContent ?? '';
const amountFields = () => screen.getAllByPlaceholderText('۰');

beforeEach(() => {
  fetchJson.mockReset();
  fetchJson.mockResolvedValue({});
  onSave.mockReset();
  toastFn.error.mockReset();
  toastFn.success.mockReset();
});
afterEach(() => { cleanup(); });

// v12: a new voucher form opened with «the voucher is not balanced, difference 0 rials (credit is more)»
describe('a voucher form without an amount carries no balance warning (v12)', () => {
  it('the empty form says no amount was entered; the first amount brings the warning with its difference', async () => {
    openForm();
    expect(shownText()).toContain(SHOWN.noAmount);
    for (const text of [SHOWN.notBalanced, SHOWN.difference, SHOWN.gap, SHOWN.autoBalance]) expect(shownText()).not.toContain(text);
    expect(screen.queryByText(SHOWN.addBalancingRow)).toBeNull();

    fireEvent.change(amountFields()[0], { target: { value: '250000' } });
    await waitFor(() => expect(shownText()).toContain(SHOWN.notBalanced));
    expect(shownText()).toContain(SHOWN.debitMore);
    expect(shownText()).toContain(SHOWN.autoBalance);
    expect(screen.getByText(SHOWN.addBalancingRow)).toBeTruthy();
    expect(shownText()).not.toContain(SHOWN.noAmount);
  });

  it('Ctrl+S, Alt+B and Space in an empty amount say the same and neither save nor claim a balanced voucher', () => {
    openForm();
    fireEvent.change(screen.getByLabelText(SHOWN.descriptionLabel), { target: { value: 'سند آزمایشی' } });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'b', altKey: true });
    fireEvent.keyDown(amountFields()[0], { key: ' ' });
    expect(toastFn.error.mock.calls).toEqual([[SHOWN.noAmount], [SHOWN.noAmount], [SHOWN.noAmount]]);
    expect(toastFn.success).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
});

// v12: the other columns took the whole table and left 33 pixels, one letter, to the description of a row. The width itself
// is measured in a real browser (e2e/critical-path.spec.ts); this checks the sum the columns are built on.
describe('the description column of the voucher rows keeps a readable width (v12)', () => {
  it('the least width of the table leaves at least 190 pixels after the fixed columns', () => {
    openForm();
    const description = screen.getByRole('columnheader', { name: SHOWN.rowDescription });
    const table = description.closest('table') as HTMLTableElement;
    expect(table.className).toContain('table-fixed');
    const least = Number(/min-w-\[(\d+)px\]/.exec(table.className)?.[1]);
    const others = Array.from(table.querySelectorAll('th')).filter(th => th !== description).map(th => {
      const [, rem, step] = /\bw-(?:\[([\d.]+)rem\]|(\d+))/.exec(th.className) ?? [];
      return rem ? Number(rem) * 16 : Number(step) * 4;
    });
    expect(least - others.reduce((sum, width) => sum + width, 0)).toBeGreaterThanOrEqual(190);
  });
});
