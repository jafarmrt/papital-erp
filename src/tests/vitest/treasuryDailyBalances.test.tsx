import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { TreasuryImportDailyBalances } from '../../components/historyImport/TreasuryImportDailyBalances';
import { treasuryDailyBalances, type DailyBalanceRow } from '../../lib/historyImport/treasuryDailyBalances';
import type { TreasuryImportAccountDays } from '../../lib/historyImport/treasuryHistoryImport';

// v12, request 19: the balance of every account at the end of each day of the file, all its rows counted

const row = (rowNo: number, isoDate: string, kind: DailyBalanceRow['row']['kind'], bankAccountId: number, amount: string, toBankAccountId?: number): DailyBalanceRow =>
  ({ row: { rowNo, sheet: 'هزینه‌ها', kind, bankAccountId, toBankAccountId }, isoDate, amount });
const rials = (id: number, currentBalance: string) => ({ id, currency: 'IRR', currentBalance });
const daysOf = (a: TreasuryImportAccountDays | undefined) => a?.days.map(d => `${d.date} ${d.balance}`);

describe('treasuryDailyBalances', () => {
  it('names the first day the money runs out, the row that did it and the most that is missing that day', () => {
    const [a] = treasuryDailyBalances([rials(1, '100')], [
      row(2, '2026-07-23', 'payment', 1, '60'),
      row(3, '2026-07-24', 'payment', 1, '70'),
      row(4, '2026-07-24', 'payslip', 1, '20.5'),
      row(5, '2026-07-25', 'receipt', 1, '500'),
      row(6, '2026-07-26', 'payment', 1, '900'),
    ], []);
    expect(a.opening).toBe('100');
    expect(daysOf(a)).toEqual(['2026-07-23 40', '2026-07-24 -50.5', '2026-07-25 449.5', '2026-07-26 -450.5']);
    expect(a.shortfall).toEqual({ date: '2026-07-24', amount: '50.5', sheet: 'هزینه‌ها', rowNo: 3 });
    expect(a.lowest).toEqual({ date: '2026-07-26', balance: '-450.5' });
  });

  it('counts a transfer in both accounts and a colleague\'s own expense in none', () => {
    const [from, to, idle] = treasuryDailyBalances([rials(1, '100'), rials(2, '0'), rials(3, '7')], [
      row(2, '2026-07-23', 'transfer', 1, '40', 2),
      row(3, '2026-07-23', 'colleague_expense', 0, '900'),
      row(4, '2026-07-24', 'payment', 2, '40'),
    ], []);
    expect(daysOf(from)).toEqual(['2026-07-23 60']);
    expect(daysOf(to)).toEqual(['2026-07-23 40', '2026-07-24 0']);
    expect(to.shortfall).toBeUndefined();
    expect(idle).toBeUndefined();
  });

  it('shows a day that dips below zero and recovers, since the row on the dip is refused', () => {
    const [middle] = treasuryDailyBalances([rials(2, '0'), rials(1, '100'), rials(3, '0')], [row(5, '2026-07-23', 'transfer', 2, '30', 3), row(6, '2026-07-23', 'transfer', 1, '40', 2)], []);
    expect(daysOf(middle)).toEqual(['2026-07-23 10']);
    expect(middle.shortfall).toMatchObject({ date: '2026-07-23', amount: '30', rowNo: 5 });
  });

  it('tells how many rows of an account are not counted: held ones, and ones the books can never hold', () => {
    const accounts = treasuryDailyBalances([rials(1, '100'), { id: 2, currency: 'EUR', currentBalance: '5' }], [
      row(2, '2026-07-23', 'transfer', 1, '40', 2), // another currency
      row(4, '2026-07-23', 'transfer', 1, '900', 8), // an account that is gone
      row(5, '2026-07-23', 'transfer', 1, '900'), // no target
      row(6, '2026-07-23', 'transfer', 1, '900', 1), // the same account
      row(7, '2026-07-23', 'payslip', 2, '900'), // wages from a foreign account
    ], [row(3, '', 'payment', 1, '')]);
    expect(accounts.map(a => [a.bankAccountId, a.leftOut, a.days.length, a.lowest, a.shortfall])).toEqual([[1, 5, 0, undefined, undefined], [2, 2, 0, undefined, undefined]]);
  });
});

describe('TreasuryImportDailyBalances', () => {
  afterEach(cleanup);
  const accounts = treasuryDailyBalances([rials(1, '1000'), { id: 2, currency: 'EUR', currentBalance: '10.25' }, rials(3, '100')], [
    row(2, '2026-07-23', 'payment', 1, '10'),
    row(3, '2026-07-23', 'payment', 2, '1.5'),
    row(4, '2026-07-23', 'payment', 3, '130'),
    row(5, '2026-07-24', 'receipt', 3, '50'),
  ], [row(6, '2026-07-23', 'payment', 1, '10')]);
  const show = (outdated = false) => render(<TreasuryImportDailyBalances accounts={accounts} outdated={outdated} bankTitle={id => `حساب ${id}`} rialText={a => `${a} IRR`} />);

  it('puts the account that runs out first, opened, with its red day, amount and row', () => {
    const { container } = show();
    const cards = [...container.querySelectorAll('details')];
    expect(cards.map(c => [c.querySelector('summary')?.textContent?.slice(0, 6), c.open])).toEqual([['حساب 3', true], ['حساب 1', false], ['حساب 2', false]]);
    const red = [...cards[0].querySelectorAll('tbody tr')].map(tr => tr.className.includes('bg-rose'));
    expect(red).toEqual([true, false]);
    expect(within(cards[0]).getByText(/30 IRR کم است، از ردیف ۴ برگهٔ «هزینه‌ها»/)).toBeTruthy();
    expect(cards[1].textContent).toContain('۱ ردیف این حساب در این مانده‌ها نیست');
    expect(cards[1].textContent).toContain('با ردیف‌های شمرده‌شده کمبودی ندارد');
    // a foreign account is shown in its own currency
    expect(cards[2].textContent).toContain('۸٫۷۵ یورو');
    expect(screen.queryByText(/پس از تیک‌های تازه/)).toBeNull();
  });

  it('says the figures are of the last preview once a tick changed', () => {
    show(true);
    expect(screen.getByText(/پس از تیک‌های تازه/)).toBeTruthy();
  });
});
