import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LedgerView } from '../../components/accounting/reports/LedgerView';
import type { Account, AccountLedgerReport } from '../../types';
import { READ_OK } from './helpers/readStates';
import { shown } from './helpers/shownText';
import { codeInText } from '../../utils';

afterEach(cleanup);

// the account card as GET /accounting/reports/ledger returns it: the server puts the opening row first (`isOpening`)
const card: AccountLedgerReport = {
  items: [
    { voucherId: 0, voucherNumber: 0, date: '2026-03-21', description: 'مانده ابتدای دوره', accountName: '', accountCode: '', currency: 'IRR', debit: 50_000_000, credit: 0, runningBalance: 50_000_000, isOpening: true },
    { voucherId: 9, voucherNumber: 120, date: '2026-04-01', description: 'دریافت از مشتری', accountName: 'صندوق', accountCode: '1101', currency: 'IRR', debit: 10_000_000, credit: 0, runningBalance: 60_000_000 },
  ],
  openingBalance: 50_000_000, totalDebit: 10_000_000, totalCredit: 0, finalBalance: 60_000_000, currency: 'IRR',
  total: 1, page: 1, limit: 200,
};
const accounts = [
  { id: 1, code: '1', name: 'دارایی‌ها', level: 'group' },
  { id: 1101, code: '1101', name: 'صندوق', level: 'subsidiary' },
] as unknown as Account[];

function renderLedger(selected: number) {
  return render(<LedgerView read={READ_OK} accounts={accounts} ledgerReport={card} shownAccountId={selected} selectedLedgerAccountId="" setSelectedLedgerAccountId={() => {}}
    onApplyLedgerFilter={() => {}} onFetchLedger={() => {}} onPageChange={() => {}} startDate="2026-03-21" endDate="" />);
}

// v9.0.118 (TD-574, B03-32): the ledger printed «مانده ابتدای دوره» twice (its own row and the server's) and its title read
// `accountName`, which the server never sends, so it said only «دفتر معین حساب».
describe('account card view (TD-574)', () => {
  it('prints the server opening row once, numbers the first voucher row 1 in Persian digits and names the account in the title', () => {
    const { container } = renderLedger(1101);
    expect(screen.getAllByText('مانده ابتدای دوره')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 4 }).textContent?.trim()).toBe(`دفتر حساب معین ${codeInText('1101')} - صندوق`);
    const firstVoucherRow = screen.getByText('دریافت از مشتری').closest('tr')!;
    expect(firstVoucherRow.querySelector('td')!.textContent).toBe('۱');
    expect(container.textContent).toContain('۶۰٬۰۰۰٬۰۰۰');
  });

  it('a group card says it carries its sub-accounts and names the sub-account of each row', () => {
    renderLedger(1);
    expect(screen.getByRole('heading', { level: 4 }).textContent?.trim()).toBe(`دفتر حساب گروه ${codeInText('1')} - دارایی‌ها`);
    expect(screen.getByText('با گردش همه زیرحساب‌ها')).toBeTruthy();
    expect(screen.getByText(shown('۱۱۰۱ - صندوق'))).toBeTruthy();
  });
});
